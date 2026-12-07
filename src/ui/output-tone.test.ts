import { describe, expect, it } from "vitest";
import { classifyOutput, classifyOutputLine, TONE_MAX_LINES, toneIsWorthIt } from "./output-tone";

describe("classifyOutputLine", () => {
  it("colours a unified diff by sign, but treats its header as a hunk", () => {
    expect(classifyOutputLine("--- a/src/app.ts")).toBe("hunk");
    expect(classifyOutputLine("+++ b/src/app.ts")).toBe("hunk");
    expect(classifyOutputLine("@@ -12,7 +12,9 @@")).toBe("hunk");
    expect(classifyOutputLine("-  return old;")).toBe("removed");
    expect(classifyOutputLine("+  return next;")).toBe("added");
  });

  it("recognises passing and failing test output", () => {
    expect(classifyOutputLine("✓ renders the panel")).toBe("success");
    expect(classifyOutputLine("PASS src/ui/app.test.ts")).toBe("success");
    expect(classifyOutputLine("Tests  1114 passed (1114)")).toBe("success");
    expect(classifyOutputLine("✗ renders the panel")).toBe("failure");
    expect(classifyOutputLine("FAIL src/ui/app.test.ts")).toBe("failure");
    expect(classifyOutputLine("Tests  2 failed (4)")).toBe("failure");
  });

  it("recognises compiler diagnostics", () => {
    expect(classifyOutputLine("src/ui/app.tsx:12:4: error TS2322: Type mismatch")).toBe("failure");
    expect(classifyOutputLine("src/ui/app.tsx:12:4: warning TS6133: unused value")).toBe("warning");
  });

  it("falls back to the severity word when there is no file location", () => {
    expect(classifyOutputLine("fatal: not a git repository")).toBe("failure");
    expect(classifyOutputLine("Traceback (most recent call last):")).toBe("failure");
    expect(classifyOutputLine("warning: deprecated option")).toBe("warning");
  });

  it("leaves ordinary output alone", () => {
    expect(classifyOutputLine("total 48")).toBe("plain");
    expect(classifyOutputLine("drwxr-xr-x  4 user user 4096 src")).toBe("plain");
    expect(classifyOutputLine("")).toBe("plain");
    expect(classifyOutputLine("   ")).toBe("plain");
  });

  it("does not mistake prose for a severity word", () => {
    // `errors` does not match the whole word `error`, which is what keeps a
    // reassuring line from turning red.
    expect(classifyOutputLine("No errors were found")).toBe("plain");
    expect(classifyOutputLine("everything looks fine")).toBe("plain");
  });

  it("marks rule lines as structure rather than as a removed line", () => {
    expect(classifyOutputLine("================")).toBe("info");
    expect(classifyOutputLine("----------------")).toBe("info");
    expect(classifyOutputLine("--- a/src/app.ts")).toBe("hunk");
  });
});

describe("classifyOutput", () => {
  it("returns one tone per line", () => {
    const tones = classifyOutput("+a\n-b\nplain");
    expect(tones).toEqual(["added", "removed", "plain"]);
  });
});

describe("toneIsWorthIt", () => {
  it("only colours blocks that fit the budget", () => {
    expect(toneIsWorthIt(1)).toBe(true);
    expect(toneIsWorthIt(TONE_MAX_LINES)).toBe(true);
    expect(toneIsWorthIt(TONE_MAX_LINES + 1)).toBe(false);
    expect(toneIsWorthIt(0)).toBe(false);
  });
});
