import { describe, expect, it } from "vitest";
import type { ChatEntry } from "../types/index";
import { anchorRowIndex, buildTurnAnchors, findInRows, nextMatchIndex, rowPreview } from "./navigation";
import { reduceRows, type TranscriptRowModel } from "./rows";

function textEntry(type: "user" | "assistant" | "tool_result", content: string, at = 0): ChatEntry {
  return { type, content, timestamp: new Date(1_000_000 + at) } as ChatEntry;
}

function rowsFor(entries: ChatEntry[]): TranscriptRowModel[] {
  return reduceRows(entries, "high");
}

describe("findInRows", () => {
  it("returns nothing for an empty query", () => {
    expect(findInRows(rowsFor([textEntry("user", "hello")]), "  ")).toEqual([]);
  });

  it("matches case-insensitively and keeps row order", () => {
    const rows = rowsFor([
      textEntry("user", "Deploy the API"),
      textEntry("assistant", "Ready"),
      textEntry("user", "deploy again"),
    ]);
    const matches = findInRows(rows, "deploy");
    expect(matches.map((m) => m.rowIndex)).toEqual([0, 2]);
  });

  it("finds text inside a folded group", () => {
    const entries = Array.from({ length: 3 }, (_, i) => ({
      ...textEntry("tool_result", `secret-${i}`, i),
      toolResult: { success: true, output: `secret-${i}` },
    }));
    const rows = reduceRows(entries, "low");
    expect(rows).toHaveLength(1);
    expect(findInRows(rows, "secret-1")).toHaveLength(1);
  });

  it("does not match turn-footer rows", () => {
    const rows = rowsFor([textEntry("user", "hi"), textEntry("tool_result", "ok"), textEntry("assistant", "done")]);
    expect(findInRows(rows, "Turn complete")).toEqual([]);
  });
});

describe("nextMatchIndex", () => {
  it("wraps forward and backward", () => {
    expect(nextMatchIndex(-1, 3)).toBe(0);
    expect(nextMatchIndex(0, 3, -1)).toBe(2);
    expect(nextMatchIndex(2, 3)).toBe(0);
  });

  it("returns -1 with no matches", () => {
    expect(nextMatchIndex(0, 0)).toBe(-1);
  });
});

describe("rowPreview", () => {
  it("labels user and assistant rows", () => {
    expect(rowPreview({ kind: "entry", index: 0, entry: textEntry("user", "hello") })).toBe("You: hello");
    expect(rowPreview({ kind: "entry", index: 1, entry: textEntry("assistant", "hi") })).toBe("Cortex: hi");
  });

  it("flattens newlines and truncates long text", () => {
    const preview = rowPreview({ kind: "entry", index: 0, entry: textEntry("user", "a\nb\nc") }, 8);
    expect(preview).toBe("You: a…");
  });
});

describe("buildTurnAnchors", () => {
  it("pairs a user message with the following assistant reply", () => {
    const rows = rowsFor([
      textEntry("user", "first question"),
      textEntry("assistant", "first answer"),
      textEntry("user", "second question"),
      textEntry("assistant", "second answer"),
    ]);
    const anchors = buildTurnAnchors(rows);
    expect(anchors).toHaveLength(2);
    expect(anchors[0]!.userIndex).toBe(0);
    expect(anchors[0]!.assistantIndex).toBe(1);
    expect(anchors[1]!.userIndex).toBe(2);
    expect(anchors[1]!.assistantIndex).toBe(3);
  });

  it("keeps an open turn when no assistant reply exists yet", () => {
    const rows = rowsFor([textEntry("user", "pending")]);
    const anchors = buildTurnAnchors(rows);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.assistantIndex).toBeNull();
  });

  it("ignores tool_result and footer rows", () => {
    const rows = rowsFor([textEntry("user", "q"), textEntry("tool_result", "ok"), textEntry("assistant", "a")]);
    const anchors = buildTurnAnchors(rows);
    expect(anchors).toHaveLength(1);
    expect(anchors[0]!.assistantIndex).toBe(2);
  });
});

describe("anchorRowIndex", () => {
  it("jumps to the assistant row when the turn is complete", () => {
    const rows = rowsFor([textEntry("user", "q"), textEntry("tool_result", "ok"), textEntry("assistant", "a")]);
    const [anchor] = buildTurnAnchors(rows);
    expect(anchorRowIndex(anchor!, rows)).toBe(2);
  });

  it("falls back to the user row when the assistant row is missing", () => {
    const rows = rowsFor([textEntry("user", "q")]);
    const [anchor] = buildTurnAnchors(rows);
    expect(anchorRowIndex(anchor!, rows)).toBe(0);
  });
});
