import { createTwoFilesPatch, parsePatch as parseUnified } from "diff";
import { describe, expect, it } from "vitest";
import type { ChatEntry, ToolCall } from "../types/index";
import {
  bodyLineCount,
  compactTaskLabel,
  diffIsExpandable,
  parsePatch,
  reasoningLineCount,
  reasoningSummary,
  toolArgs,
  toolGlyph,
  toolLabel,
  toolOutputBody,
  toolOutputIsExpandable,
  toolRailTone,
  toolResultCount,
  truncateBlock,
  truncateLine,
  truncatePatch,
  tryParseArg,
  withCount,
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

describe("truncatePatch", () => {
  const patch = [
    "Index: a.ts",
    "===================================================================",
    "--- a.ts",
    "+++ a.ts",
    "@@ -1,4 +1,4 @@",
    " one",
    " two",
    "-three",
    "+THREE",
    " four",
  ].join("\n");

  it("keeps the header and the first rows, and reports what is hidden", () => {
    const cut = truncatePatch(patch, 3);
    expect(cut.patch).toContain("--- a.ts");
    expect(cut.patch).toContain("@@ -1,3 +1,2 @@");
    expect(cut.patch).toContain(" one");
    expect(cut.patch).toContain("-three");
    expect(cut.patch).not.toContain("+THREE");
    expect(cut.patch).not.toContain(" four");
    expect(cut.hidden).toBe(2);
  });

  it("leaves a short patch alone", () => {
    const cut = truncatePatch(patch, 50);
    expect(cut.patch).toBe(patch);
    expect(cut.hidden).toBe(0);
  });

  it("stops at the first hunk of a multi hunk patch", () => {
    const multi = `${patch}\n@@ -20 +20 @@\n-twenty\n+TWENTY`;
    const cut = truncatePatch(multi, 2);
    expect(cut.patch).not.toContain("-twenty");
    expect(cut.hidden).toBe(5);
  });
});

describe("truncatePatch output is accepted by the diff library", () => {
  const body = (n: number, tag: string) => `${Array.from({ length: n }, (_, i) => `${tag}${i}`).join("\n")}\n`;
  const makePatch = (before: string, after: string) =>
    createTwoFilesPatch("f.ts", "f.ts", before, after, "", "", { context: 3 });
  const middle = (n: number, tag: string) => `top\n${body(n, tag)}end\n`;

  it.each([
    ["new file", makePatch("", body(60, "x"))],
    ["emptied file", makePatch(body(60, "x"), "")],
    ["replaced block", makePatch(middle(30, "a"), middle(30, "b"))],
    ["added block", makePatch(middle(0, ""), middle(30, "b"))],
    ["no trailing newline", makePatch("a\nb", body(30, "z").trimEnd())],
    ["several hunks", makePatch(body(60, "k"), body(60, "k").replace("k5\n", "K5\n").replace("k40\n", "K40\n"))],
  ])("%s, at every cut", (_name, patch) => {
    const total = truncatePatch(patch, Number.MAX_SAFE_INTEGER);
    expect(total.patch).toBe(patch);
    const rows = parseUnified(patch)[0]
      .hunks.flatMap((h) => h.lines)
      .filter((l) => !l.startsWith("\\"));
    for (let max = 1; max <= rows.length; max++) {
      const cut = truncatePatch(patch, max);
      const shown = parseUnified(cut.patch)[0]
        .hunks.flatMap((h) => h.lines)
        .filter((l) => !l.startsWith("\\"));
      expect(shown).toEqual(rows.slice(0, max));
      expect(cut.hidden).toBe(rows.length - max);
    }
  });

  it("keeps each hunk's own line numbers when the cut spans two hunks", () => {
    const patch = makePatch(body(60, "k"), body(60, "k").replace("k5\n", "K5\n").replace("k40\n", "K40\n"));
    const starts = (p: string) => parseUnified(p)[0].hunks.map((h) => [h.oldStart, h.newStart]);
    expect(starts(truncatePatch(patch, 10).patch)).toEqual(starts(patch));
  });

  it("keeps a removed `-- x` line that looks like a file header", () => {
    const patch = makePatch(`-- old\n${body(30, "a")}`, `++ new\n${body(30, "b")}`);
    expect(() => parseUnified(truncatePatch(patch, 20).patch)).not.toThrow();
    expect(truncatePatch(patch, 20).patch).toContain("--- old");
  });
});

describe("tool row anatomy", () => {
  it("gives each tool its own single character glyph", () => {
    expect(toolGlyph("read_file")).toBe("→");
    expect(toolGlyph("write_file")).toBe("←");
    expect(toolGlyph("edit_file")).toBe("←");
    expect(toolGlyph("bash")).toBe("$");
    expect(toolGlyph("grep")).toBe("✱");
    expect(toolGlyph("glob")).toBe("✱");
    expect(toolGlyph("something-new")).toBe("→");
  });

  it("keeps every glyph to one visible character", () => {
    for (const name of ["read_file", "write_file", "edit_file", "bash", "grep", "glob", "task", "lsp", "todo_write"]) {
      expect([...toolGlyph(name)]).toHaveLength(1);
    }
  });

  it("reports a finished tool's result count", () => {
    expect(toolResultCount("grep", "Found 3 matches\nsrc/a.ts:1:x")).toBe("3 matches");
    expect(toolResultCount("grep", "Found 1 match\nsrc/a.ts:1:x")).toBe("1 match");
    expect(toolResultCount("grep", "No matches found.")).toBe("0 matches");
    expect(toolResultCount("glob", "src/a.ts\nsrc/b.ts\n")).toBe("2 files");
    expect(toolResultCount("glob", "src/a.ts")).toBe("1 file");
    expect(toolResultCount("glob", "No files matched.")).toBe("0 files");
    expect(toolResultCount("read_file", "a\nb\nc\n")).toBe("3 lines");
  });

  it("stays quiet when there is nothing to count", () => {
    expect(toolResultCount("grep", "")).toBe("");
    expect(toolResultCount("bash", "some output")).toBe("");
    expect(withCount("grep foo", "")).toBe("grep foo");
    expect(withCount("grep foo", "3 matches")).toBe("grep foo · 3 matches");
  });
});

describe("thinking block summary", () => {
  it("takes the first non-empty line and flattens its whitespace", () => {
    expect(reasoningSummary("\n\n  the user wants\n  two things")).toBe("the user wants");
    expect(reasoningSummary("a\t\tb   c")).toBe("a b c");
    expect(reasoningSummary("")).toBe("");
  });

  it("cuts at a word boundary instead of mid word", () => {
    const long =
      "alpha bravo charlie delta echo foxtrot golf hotel india juliet kilo lima mike november oscar papa quebec";
    const summary = reasoningSummary(long, 40);
    expect(summary.endsWith("…")).toBe(true);
    expect(summary.length).toBeLessThanOrEqual(41);
    expect(long.startsWith(summary.slice(0, -1).trimEnd())).toBe(true);
    // Never leaves half a word before the ellipsis.
    expect(summary.slice(0, -1).endsWith(" ")).toBe(false);
  });

  it("leaves a short thought whole", () => {
    expect(reasoningSummary("check the tests")).toBe("check the tests");
  });

  it("counts the non-empty lines", () => {
    expect(reasoningLineCount("a\n\nb\n")).toBe(2);
    expect(reasoningLineCount("one line")).toBe(1);
    expect(reasoningLineCount("")).toBe(0);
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

  it("counts file body lines without shell noise", () => {
    const esc = String.fromCharCode(27);
    expect(bodyLineCount("a\nb\nc\n")).toBe(3);
    expect(bodyLineCount("a\n\n\nb")).toBe(2);
    expect(bodyLineCount(`${esc}[32mone${esc}[0m\ntwo`)).toBe(2);
    expect(bodyLineCount("")).toBe(0);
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

describe("toolRailTone", () => {
  it("groups tools by the kind of work they do", () => {
    expect(toolRailTone("read_file")).toBe("read");
    expect(toolRailTone("grep")).toBe("read");
    expect(toolRailTone("edit_file")).toBe("write");
    expect(toolRailTone("write_file")).toBe("write");
    expect(toolRailTone("bash")).toBe("run");
    expect(toolRailTone("web_fetch")).toBe("search");
    expect(toolRailTone("task")).toBe("agent");
    expect(toolRailTone("todo_write")).toBe("plan");
  });

  it("falls back to run for an unknown tool", () => {
    expect(toolRailTone("some_future_tool")).toBe("run");
  });
});
