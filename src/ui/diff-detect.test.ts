import { parsePatch } from "diff";
import { describe, expect, it } from "vitest";
import { hasDetectableDiff, keepTail, MAX_DETECTED_DIFF_LINES, splitCommandOutput } from "./diff-detect";

const GIT_DIFF = [
  "$ git diff src/ui/rows.ts",
  "diff --git a/src/ui/rows.ts b/src/ui/rows.ts",
  "index 1a2b3c4..5d6e7f8 100644",
  "--- a/src/ui/rows.ts",
  "+++ b/src/ui/rows.ts",
  "@@ -10,3 +10,4 @@ export function toolLabel(tc: ToolCall) {",
  "   const args = toolArgs(tc);",
  "-  return args;",
  '+  if (!args) return "Running command...";',
  "+  return args;",
  " }",
].join("\n");

describe("splitCommandOutput", () => {
  it("returns plain output as a single text segment", () => {
    const segments = splitCommandOutput("Checked 308 files in 805ms.\nNo fixes applied.");
    expect(segments).toHaveLength(1);
    expect(segments[0].kind).toBe("text");
    expect(segments[0].kind === "text" && segments[0].text).toContain("No fixes applied.");
  });

  it("keeps the command line as text and promotes the patch after it", () => {
    const segments = splitCommandOutput(GIT_DIFF);
    expect(segments.map((s) => s.kind)).toEqual(["text", "diff"]);
    expect(segments[0].kind === "text" && segments[0].text).toBe("$ git diff src/ui/rows.ts");
  });

  it("reads the file path from the git header", () => {
    const diff = splitCommandOutput(GIT_DIFF)[1];
    expect(diff.kind).toBe("diff");
    if (diff.kind !== "diff") return;
    expect(diff.filePath).toBe("src/ui/rows.ts");
  });

  it("counts additions and removals, ignoring the --- and +++ headers", () => {
    const diff = splitCommandOutput(GIT_DIFF)[1];
    if (diff.kind !== "diff") throw new Error("expected a diff segment");
    expect(diff.removals).toBe(1);
    expect(diff.additions).toBe(2);
  });

  it("synthesises file headers for a bare hunk", () => {
    const bare = ["@@ -1 +1 @@", "-old line", "+new line"].join("\n");
    const [diff] = splitCommandOutput(bare);
    expect(diff.kind).toBe("diff");
    if (diff.kind !== "diff") return;
    expect(diff.patch.startsWith("--- a/")).toBe(true);
    expect(diff.patch).toContain("+++ b/");
    expect(diff.patch).toContain("@@ -1 +1 @@");
  });

  it("detects a diff with only --- and +++ headers, no git line", () => {
    const plain = ["--- a/x.ts", "+++ b/x.ts", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    const diff = splitCommandOutput(plain)[0];
    expect(diff.kind).toBe("diff");
    if (diff.kind !== "diff") return;
    expect(diff.filePath).toBe("x.ts");
  });

  it("never mistakes a bulleted list for a diff", () => {
    const list = ["Build failed:", "- missing dependency", "- bad config", "- retry"].join("\n");
    const segments = splitCommandOutput(list);
    expect(segments).toHaveLength(1);
    expect(segments[0].kind).toBe("text");
  });

  it("splits output on both sides of a patch", () => {
    const mixed = ["running tests", GIT_DIFF.split("\n").slice(1).join("\n"), "done"].join("\n");
    const segments = splitCommandOutput(mixed);
    expect(segments.map((s) => s.kind)).toEqual(["text", "diff", "text"]);
  });

  it("leaves an oversized block as text rather than rendering a huge diff", () => {
    const huge = [
      "diff --git a/big.ts b/big.ts",
      "--- a/big.ts",
      "+++ b/big.ts",
      "@@ -1 +1 @@",
      ...Array.from({ length: MAX_DETECTED_DIFF_LINES + 10 }, (_, i) => `+line ${i}`),
    ].join("\n");
    const segments = splitCommandOutput(huge);
    expect(segments.every((s) => s.kind === "text")).toBe(true);
  });

  it("requires a change line, so a header alone is not a diff", () => {
    const headersOnly = ["diff --git a/x.ts b/x.ts", "--- a/x.ts", "+++ b/x.ts"].join("\n");
    expect(splitCommandOutput(headersOnly).every((s) => s.kind === "text")).toBe(true);
  });

  it("preserves the exact body of a removed line", () => {
    const diff = splitCommandOutput(GIT_DIFF)[1];
    if (diff.kind !== "diff") throw new Error("expected a diff segment");
    expect(diff.patch).toContain("-  return args;");
  });

  it("returns nothing for empty output", () => {
    expect(splitCommandOutput("")).toEqual([]);
  });
});

describe("hasDetectableDiff", () => {
  it("is true for git diff output", () => {
    expect(hasDetectableDiff(GIT_DIFF)).toBe(true);
  });

  it("is false for test output", () => {
    expect(hasDetectableDiff("Test Files  22 passed (22)\nTests  337 passed (337)")).toBe(false);
  });
});

describe("keepTail", () => {
  it("keeps the tail text within the budget", () => {
    const text = Array.from({ length: 30 }, (_, i) => `line ${i}`).join("\n");
    const { segments, droppedLines } = keepTail(splitCommandOutput(text), 10);
    expect(segments).toHaveLength(1);
    expect(droppedLines).toBe(20);
    expect(segments[0].kind === "text" && segments[0].text.endsWith("line 29")).toBe(true);
  });

  it("never cuts a patch in half, even over budget", () => {
    const leading = Array.from({ length: 50 }, (_, i) => `noise ${i}`).join("\n");
    const { segments, droppedLines } = keepTail(splitCommandOutput(`${leading}\n${GIT_DIFF}`), 5);
    const diff = segments.find((s) => s.kind === "diff");
    expect(diff).toBeDefined();
    if (!diff || diff.kind !== "diff") return;
    expect(diff.patch).toContain("@@ -10,3 +10,4 @@");
    expect(diff.patch).toContain("diff --git a/src/ui/rows.ts b/src/ui/rows.ts");
    expect(droppedLines).toBe(51);
  });

  it("returns everything when it already fits", () => {
    const { segments, droppedLines } = keepTail(splitCommandOutput(GIT_DIFF), 1000);
    expect(droppedLines).toBe(0);
    expect(segments.map((s) => s.kind)).toEqual(["text", "diff"]);
  });
});

describe("blank runs", () => {
  it("drops a trailing blank segment after a patch", () => {
    const segments = splitCommandOutput(`${GIT_DIFF}\n`);
    expect(segments.map((s) => s.kind)).toEqual(["text", "diff"]);
  });

  it("drops an all-blank run between two patches", () => {
    // The command line is stripped so only the two patches remain.
    const bare = GIT_DIFF.split("\n").slice(1).join("\n");
    const segments = splitCommandOutput(`${bare}\n\n\n${bare}`);
    expect(segments.map((s) => s.kind)).toEqual(["diff", "diff"]);
  });

  it("keeps blank lines that sit inside real text", () => {
    const segments = splitCommandOutput("alpha\n\nbeta");
    expect(segments).toHaveLength(1);
    expect(segments[0].kind === "text" && segments[0].text).toBe("alpha\n\nbeta");
  });
});

describe("incomplete patches", () => {
  const FULL = [
    "diff --git a/x.ts b/x.ts",
    "index 1a2b3c4..5d6e7f8 100644",
    "--- a/x.ts",
    "+++ b/x.ts",
    "@@ -1,4 +1,5 @@ fn()",
    " one",
    "-two",
    "+TWO",
    "+extra",
    " three",
    " ",
  ];

  it("renders a diff cut by head, with counts the diff library accepts", () => {
    for (let n = 7; n <= FULL.length; n++) {
      const [segment] = splitCommandOutput(FULL.slice(0, n).join("\n"));
      if (segment.kind !== "diff") throw new Error(`expected a diff at ${n} lines`);
      expect(parsePatch(segment.patch)[0].hunks[0].lines).toEqual(FULL.slice(5, n));
      expect(segment.patch).toContain("@@ fn()");
    }
  });

  it("renders a complete diff whose trailing blank context was trimmed", () => {
    const [segment] = splitCommandOutput(FULL.join("\n").trim());
    expect(segment.kind).toBe("diff");
    if (segment.kind === "diff") expect(() => parsePatch(segment.patch)).not.toThrow();
  });

  it("does not pull text after a finished hunk into the diff", () => {
    const patch = ["--- a/x.ts", "+++ b/x.ts", "@@ -1 +1 @@", "-a", "+b"];
    const segments = splitCommandOutput([...patch, "- not a removal", "  indented"].join("\n"));
    expect(segments.map((s) => s.kind)).toEqual(["diff", "text"]);
    expect(segments[1].kind === "text" && segments[1].text).toBe("- not a removal\n  indented");
  });

  it("falls back to text when the diff library rejects the patch", () => {
    const broken = ["diff --git a/x.ts b/x.ts", "--- a/x.ts", "@@ -1 +1 @@", "-a", "+b"].join("\n");
    const segments = splitCommandOutput(broken);
    for (const s of segments) if (s.kind === "diff") expect(() => parsePatch(s.patch)).not.toThrow();
  });
});

describe("patches covering several files", () => {
  const file = (name: string) => [
    `diff --git a/${name} b/${name}`,
    "index 1a2b3c4..5d6e7f8 100644",
    `--- a/${name}`,
    `+++ b/${name}`,
    "@@ -1,2 +1,2 @@",
    " same",
    `-old ${name}`,
    `+new ${name}`,
  ];
  const diffs = (lines: string[]) => splitCommandOutput(lines.join("\n")).filter((s) => s.kind === "diff");

  it("gives every file its own diff with its own counts", () => {
    const found = diffs([...file("a.ts"), ...file("b.ts"), ...file("c.ts")]);
    expect(found.map((d) => d.filePath)).toEqual(["a.ts", "b.ts", "c.ts"]);
    for (const d of found) {
      expect([d.additions, d.removals]).toEqual([1, 1]);
      expect(parsePatch(d.patch)).toHaveLength(1);
    }
  });

  it("splits files that have only --- and +++ headers", () => {
    const found = diffs([...file("a.ts").slice(2), ...file("b.ts").slice(2)]);
    expect(found.map((d) => d.filePath)).toEqual(["a.ts", "b.ts"]);
  });

  it("keeps a rename or binary change between two diffs as text, in order", () => {
    const rename = ["diff --git a/x.png b/y.png", "similarity index 100%", "rename from x.png", "rename to y.png"];
    const segments = splitCommandOutput([...file("a.ts"), ...rename, ...file("b.ts")].join("\n"));
    expect(segments.map((s) => s.kind)).toEqual(["diff", "text", "diff"]);
    expect(segments[1].kind === "text" && segments[1].text).toBe(rename.join("\n"));
  });

  it("does not split at changed lines that look like file headers", () => {
    const sql = [
      "--- a/q.sql",
      "+++ b/q.sql",
      "@@ -1,2 +1,2 @@",
      " x",
      "--- old",
      "+++ new",
      "@@ -9 +9 @@",
      "-a",
      "+b",
    ];
    const found = diffs(sql);
    expect(found).toHaveLength(1);
    expect(parsePatch(found[0].patch)[0].hunks.map((h) => h.lines)).toEqual([
      [" x", "--- old", "+++ new"],
      ["-a", "+b"],
    ]);
  });

  it("counts a removed SQL comment as a change", () => {
    const found = diffs(["--- a/q.sql", "+++ b/q.sql", "@@ -1,2 +1 @@", " x", "--- old"]);
    expect(found.map((d) => [d.additions, d.removals])).toEqual([[0, 1]]);
  });

  it("reports the files a collapsed view leaves out", () => {
    const { segments, droppedLines } = keepTail(splitCommandOutput([...file("a.ts"), ...file("b.ts")].join("\n")), 8);
    expect(segments).toHaveLength(1);
    expect(droppedLines).toBe(8);
  });
});
