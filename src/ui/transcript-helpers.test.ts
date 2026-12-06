import { describe, expect, it } from "vitest";
import type { ChatEntry, ToolCall } from "../types/index";
import {
  compactTaskLabel,
  diffIsExpandable,
  parsePatch,
  toolArgs,
  toolLabel,
  toolOutputBody,
  toolOutputIsExpandable,
  truncateBlock,
  truncateLine,
  tryParseArg,
} from "./transcript-helpers";

function tc(name: string, args: Record<string, unknown>): ToolCall {
  return { id: "c1", type: "function", function: { name, arguments: JSON.stringify(args) } };
}

function resultEntry(
  name: string,
  args: Record<string, unknown>,
  content: string,
  extra: Partial<ChatEntry> = {},
): ChatEntry {
  return {
    type: "tool_result",
    content,
    timestamp: new Date(1_000_000),
    toolCall: tc(name, args),
    toolResult: { success: true, output: content },
    ...extra,
  } as ChatEntry;
}

describe("toolArgs / toolLabel / tryParseArg", () => {
  it("extracts the command from a bash call", () => {
    expect(toolArgs(tc("bash", { command: "git status" }))).toBe("git status");
    expect(toolLabel(tc("bash", { command: "git status" }))).toBe("git status");
  });

  it("labels background bash calls", () => {
    expect(toolLabel(tc("bash", { command: "npm run dev", background: true }))).toBe("Background: npm run dev");
  });

  it("handles malformed arguments without throwing", () => {
    const bad = { id: "x", type: "function", function: { name: "bash", arguments: "not json" } } as ToolCall;
    expect(toolArgs(bad)).toBe("");
    expect(tryParseArg(bad, "command")).toBe("");
    expect(toolLabel(bad)).toBe("Running command...");
  });

  it("reads a named argument", () => {
    expect(tryParseArg(tc("read_file", { path: "/a.ts" }), "path")).toBe("/a.ts");
  });
});

describe("parsePatch / diffIsExpandable", () => {
  it("parses added, removed, context and separator rows", () => {
    const patch = [
      "--- a.ts",
      "+++ b.ts",
      "@@ -1,2 +1,2 @@",
      " context",
      "-old",
      "+new",
      "@@ -10 +10 @@",
      " tail",
    ].join("\n");
    const rows = parsePatch(patch);
    expect(rows.filter((r) => r.kind === "added")).toHaveLength(1);
    expect(rows.filter((r) => r.kind === "removed")).toHaveLength(1);
    expect(rows.filter((r) => r.kind === "separator")).toHaveLength(1);
  });

  it("reports expansion only for long diffs", () => {
    const short = resultEntry("edit_file", { path: "a.ts" }, "ok", {
      toolResult: { success: true, output: "ok", diff: { filePath: "a.ts", patch: "@@ -1 +1 @@\n-a\n+b" } } as never,
    });
    expect(diffIsExpandable(short)).toBe(false);
    const longPatch = ["@@ -1,50 +1,50 @@", ...Array.from({ length: 30 }, (_, i) => `+line ${i}`)].join("\n");
    const long = resultEntry("edit_file", { path: "a.ts" }, "ok", {
      toolResult: { success: true, output: "ok", diff: { filePath: "a.ts", patch: longPatch } } as never,
    });
    expect(diffIsExpandable(long)).toBe(true);
  });
});

describe("tool output helpers", () => {
  it("strips no-output placeholders", () => {
    expect(toolOutputBody("Command executed successfully (no output)")).toBe("");
    expect(toolOutputBody("  ")).toBe("");
    expect(toolOutputBody("line 1\nline 2")).toBe("line 1\nline 2");
  });

  it("flags only long successful bash output", () => {
    const long = resultEntry("bash", { command: "ls" }, Array.from({ length: 12 }, (_, i) => `l${i}`).join("\n"));
    expect(toolOutputIsExpandable(long)).toBe(true);
    const short = resultEntry("bash", { command: "ls" }, "one\ntwo");
    expect(toolOutputIsExpandable(short)).toBe(false);
    const failed = { ...long, toolResult: { success: false, output: long.content } } as ChatEntry;
    expect(toolOutputIsExpandable(failed)).toBe(false);
  });

  it("truncates blocks with a count", () => {
    expect(truncateBlock("a\nb\nc", 2)).toBe("a\nb\n… 1 more lines");
    expect(truncateBlock("a\nb", 2)).toBe("a\nb");
  });
});

describe("text formatters", () => {
  it("compacts task labels to three words", () => {
    expect(compactTaskLabel("one two three four five")).toBe("one two three...");
    expect(compactTaskLabel("one two")).toBe("one two");
  });

  it("flattens and truncates lines", () => {
    expect(truncateLine("a\tb\nc", 5)).toBe("a b c");
    expect(truncateLine("abcdefgh", 4)).toBe("abcd…");
  });
});
