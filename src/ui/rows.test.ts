import { describe, expect, it } from "vitest";
import type { ChatEntry, ToolCall, ToolResult } from "../types/index";
import {
  categoryForTool,
  formatTurnStats,
  GROUP_MIN_SIZE,
  isQuietToolResult,
  isToolRow,
  railRoles,
  reduceRows,
  rowGap,
  summarizeCounts,
  type TranscriptRowModel,
} from "./rows";

function toolCall(name: string, args = "{}"): ToolCall {
  return { id: `call-${name}-${Math.random()}`, type: "function", function: { name, arguments: args } };
}

function toolResultEntry(name: string, result: Partial<ToolResult> = {}, at = 0): ChatEntry {
  const full: ToolResult = { success: true, output: "ok", ...result };
  return {
    type: "tool_result",
    content: full.success ? full.output || "Success" : full.error || "Error",
    timestamp: new Date(1_000_000 + at),
    toolCall: toolCall(name),
    toolResult: full,
  };
}

function textEntry(type: "user" | "assistant", content = "hello", at = 0): ChatEntry {
  return { type, content, timestamp: new Date(1_000_000 + at) };
}

describe("isQuietToolResult", () => {
  it("accepts a plain successful read", () => {
    expect(isQuietToolResult(toolResultEntry("read_file"))).toBe(true);
  });

  it("rejects failures", () => {
    expect(isQuietToolResult(toolResultEntry("bash", { success: false, error: "boom" }))).toBe(false);
  });

  it("rejects results with a diff", () => {
    const entry = toolResultEntry("edit_file", {
      diff: { filePath: "a.ts", patch: "@@ -1 +1 @@\n-a\n+b" } as never,
    });
    expect(isQuietToolResult(entry)).toBe(false);
  });

  it("rejects long output", () => {
    const entry = toolResultEntry("bash", { output: Array.from({ length: 20 }, (_, i) => `line ${i}`).join("\n") });
    expect(isQuietToolResult(entry)).toBe(false);
  });

  it("accepts the no-output placeholder", () => {
    const entry = toolResultEntry("bash", { output: "Command executed successfully (no output)" });
    expect(isQuietToolResult(entry)).toBe(true);
  });

  it("rejects non tool_result entries", () => {
    expect(isQuietToolResult(textEntry("assistant"))).toBe(false);
  });

  it("rejects structured-view tools", () => {
    expect(isQuietToolResult(toolResultEntry("todo_write"))).toBe(false);
    expect(isQuietToolResult(toolResultEntry("ask_user"))).toBe(false);
  });
});

describe("categoryForTool", () => {
  it("maps known tools", () => {
    expect(categoryForTool("bash")).toBe("commands");
    expect(categoryForTool("edit_file")).toBe("edits");
    expect(categoryForTool("read_file")).toBe("reads");
    expect(categoryForTool("grep")).toBe("searches");
  });

  it("falls back to tools for unknown names", () => {
    expect(categoryForTool("mcp__foo__bar")).toBe("tools");
  });
});

describe("summarizeCounts", () => {
  it("pluralizes and orders categories", () => {
    expect(summarizeCounts({ reads: 2, commands: 3, edits: 1 })).toBe("3 commands, 1 edit, 2 reads");
  });

  it("omits zero categories", () => {
    expect(summarizeCounts({ reads: 1 })).toBe("1 read");
  });
});

describe("formatTurnStats", () => {
  it("formats seconds and plural tools", () => {
    expect(formatTurnStats({ durationMs: 12_400, toolCount: 3 })).toBe("12.4s · 3 tools");
  });

  it("uses singular for one tool", () => {
    expect(formatTurnStats({ durationMs: 800, toolCount: 1 })).toBe("0.8s · 1 tool");
    expect(formatTurnStats({ durationMs: 0, toolCount: 2 })).toBe("2 tools");
  });

  it("switches to minutes past 60s", () => {
    expect(formatTurnStats({ durationMs: 95_000, toolCount: 2 })).toBe("1m 35s · 2 tools");
  });
});

describe("reduceRows", () => {
  it("returns one entry row per entry for an empty or short transcript", () => {
    expect(reduceRows([])).toEqual([]);
    const entries = [textEntry("user"), toolResultEntry("read_file"), textEntry("assistant")];
    const rows = reduceRows(entries);
    expect(rows.map((r) => r.kind)).toEqual(["entry", "entry", "entry", "turn-footer"]);
  });

  it("folds a run of quiet tool results into one group", () => {
    const entries = [
      textEntry("user"),
      toolResultEntry("bash", {}, 0),
      toolResultEntry("bash", {}, 500),
      toolResultEntry("read_file", {}, 900),
      toolResultEntry("read_file", {}, 1200),
      textEntry("assistant"),
    ];
    const rows = reduceRows(entries);
    expect(rows.map((r) => r.kind)).toEqual(["entry", "group", "entry", "turn-footer"]);
    const group = rows[1]!;
    if (group.kind !== "group") throw new Error("expected group");
    expect(group.startIndex).toBe(1);
    expect(group.entries).toHaveLength(4);
    expect(group.counts).toEqual({ commands: 2, reads: 2 });
    expect(group.durationMs).toBe(1200);
  });

  it(`does not fold runs shorter than ${GROUP_MIN_SIZE}`, () => {
    const entries = [toolResultEntry("read_file"), toolResultEntry("read_file")];
    expect(reduceRows(entries).map((r) => r.kind)).toEqual(["entry", "entry"]);
  });

  it("breaks a run at a non-quiet result", () => {
    const entries = [
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
      toolResultEntry("bash", { success: false, error: "boom" }),
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
    ];
    const rows = reduceRows(entries);
    // 2 quiet (unfolded) + failure row + group of 3
    expect(rows.map((r) => r.kind)).toEqual(["entry", "entry", "entry", "group"]);
  });

  it("breaks a run at assistant text", () => {
    const entries = [
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
      textEntry("assistant"),
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
    ];
    const rows = reduceRows(entries);
    expect(rows.map((r) => r.kind)).toEqual(["group", "entry", "group"]);
  });

  it("keeps every entry at high verbosity", () => {
    const entries = Array.from({ length: 6 }, () => toolResultEntry("read_file"));
    const rows = reduceRows(entries, "high");
    expect(rows).toHaveLength(6);
    expect(rows.every((r) => r.kind === "entry")).toBe(true);
  });

  it("emits a turn footer with duration and tool count after the assistant reply", () => {
    const entries = [
      textEntry("user", "hi", 0),
      toolResultEntry("bash", {}, 1000),
      toolResultEntry("read_file", {}, 2500),
      textEntry("assistant", "done", 4200),
    ];
    const rows = reduceRows(entries);
    const footer = rows[rows.length - 1]!;
    if (footer.kind !== "turn-footer") throw new Error("expected turn-footer");
    expect(footer.stats).toEqual({ durationMs: 4200, toolCount: 2 });
  });

  it("does not emit a footer for a tool-free reply", () => {
    const rows = reduceRows([textEntry("user"), textEntry("assistant")]);
    expect(rows.map((r) => r.kind)).toEqual(["entry", "entry"]);
  });

  it("does not emit a footer while the turn is still running (no assistant text yet)", () => {
    const rows = reduceRows([textEntry("user"), toolResultEntry("bash"), toolResultEntry("bash")]);
    expect(rows.some((r) => r.kind === "turn-footer")).toBe(false);
  });

  it("preserves original indices through grouping", () => {
    const entries = [
      textEntry("user"),
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
      toolResultEntry("read_file"),
    ];
    const rows = reduceRows(entries);
    const group = rows[1]!;
    if (group.kind !== "group") throw new Error("expected group");
    expect(group.entries.map((e) => e.index)).toEqual([1, 2, 3]);
  });
});

describe("rowGap", () => {
  const entryRow = (type: ChatEntry["type"]): TranscriptRowModel => ({
    kind: "entry",
    index: 0,
    entry: { type, content: "x", timestamp: new Date(0) },
  });
  const groupRow: TranscriptRowModel = {
    kind: "group",
    startIndex: 0,
    entries: [],
    counts: {},
    durationMs: 0,
  };

  it("puts no gap above the first row", () => {
    expect(rowGap(null, entryRow("assistant"))).toBe(0);
  });

  it("keeps consecutive tool rows tight", () => {
    expect(rowGap(entryRow("tool_result"), entryRow("tool_result"))).toBe(0);
    expect(rowGap(groupRow, entryRow("tool_call"))).toBe(0);
    expect(rowGap(entryRow("tool_result"), groupRow)).toBe(0);
  });

  it("separates prose from tools and prose from prose", () => {
    expect(rowGap(entryRow("assistant"), entryRow("tool_result"))).toBe(1);
    expect(rowGap(entryRow("tool_result"), entryRow("assistant"))).toBe(1);
    expect(rowGap(entryRow("user"), entryRow("assistant"))).toBe(1);
  });

  it("treats a grouped run as tool activity, not prose", () => {
    expect(isToolRow(groupRow)).toBe(true);
    expect(isToolRow(entryRow("assistant"))).toBe(false);
    expect(isToolRow({ kind: "turn-footer", endIndex: 0, stats: { durationMs: 0, toolCount: 0 } })).toBe(false);
  });
});

describe("railRoles", () => {
  const at = (n: number) => new Date(2026, 0, 1, 0, 0, n);
  const user = (n: number): ChatEntry => ({ type: "user", content: "hi", timestamp: at(n) });
  const text = (n: number): ChatEntry => ({ type: "assistant", content: "ok", timestamp: at(n) });

  it("rails every agent row of a turn and caps its footer, but never user rows or rows before the first", () => {
    const rows: TranscriptRowModel[] = [
      { kind: "entry", index: 0, entry: text(0) },
      { kind: "entry", index: 1, entry: user(1) },
      { kind: "entry", index: 2, entry: text(2) },
      { kind: "turn-footer", endIndex: 2, stats: { durationMs: 1000, toolCount: 1 } },
      { kind: "entry", index: 3, entry: user(3) },
      { kind: "entry", index: 4, entry: text(4) },
    ];
    expect(railRoles(rows)).toEqual(["none", "none", "body", "end", "none", "body"]);
  });
});

describe("turn footer after narration", () => {
  it("does not end the turn at text written before the first tool", () => {
    const at = (n: number) => new Date(2026, 0, 1, 0, 0, n);
    const entries: ChatEntry[] = [
      { type: "user", content: "read it", timestamp: at(0) },
      { type: "assistant", content: "Reading the file now.", timestamp: at(1) },
      {
        type: "tool_result",
        content: "ok",
        timestamp: at(2),
        toolCall: toolCall("read_file"),
        toolResult: { success: true, output: "x" },
      },
      { type: "assistant", content: "Done.", timestamp: at(5) },
    ];
    const rows = reduceRows(entries);
    const footer = rows.at(-1);
    expect(footer?.kind).toBe("turn-footer");
    if (footer?.kind === "turn-footer") {
      expect(footer.stats).toEqual({ durationMs: 5000, toolCount: 1 });
    }
  });
});
