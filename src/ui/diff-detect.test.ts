import { describe, expect, it } from "vitest";
import { hasDetectableDiff, keepTail, MAX_DETECTED_DIFF_LINES, splitCommandOutput } from "./diff-detect";

const GIT_DIFF = [
  "$ git diff src/ui/rows.ts",
  "diff --git a/src/ui/rows.ts b/src/ui/rows.ts",
  "index 1a2b3c4..5d6e7f8 100644",
  "--- a/src/ui/rows.ts",
  "+++ b/src/ui/rows.ts",
  "@@ -10,7 +10,8 @@ export function toolLabel(tc: ToolCall) {",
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
    const bare = ["@@ -1,2 +1,2 @@", "-old line", "+new line"].join("\n");
    const [diff] = splitCommandOutput(bare);
    expect(diff.kind).toBe("diff");
    if (diff.kind !== "diff") return;
    expect(diff.patch.startsWith("--- a/")).toBe(true);
    expect(diff.patch).toContain("+++ b/");
    expect(diff.patch).toContain("@@ -1,2 +1,2 @@");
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
    expect(diff.patch).toContain("@@ -10,7 +10,8 @@");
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
