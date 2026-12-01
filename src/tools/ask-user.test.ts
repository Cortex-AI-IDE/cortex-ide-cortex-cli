import { afterEach, describe, expect, it } from "vitest";
import { type AskQuestion, executeAskUser, formatQuestionsText, pairAskAnswers, resolveTypedAnswer } from "./ask-user";

const originalTui = process.env.CORTEX_TUI;

afterEach(() => {
  if (originalTui === undefined) delete process.env.CORTEX_TUI;
  else process.env.CORTEX_TUI = originalTui;
});

const approach: AskQuestion = {
  question: "The tests fail on Windows only. How should I fix it?",
  header: "Fix",
  options: [
    { label: "Patch the path code", description: "Use path.join everywhere; small change." },
    { label: "Skip on Windows", description: "Mark the 3 tests skipped on win32." },
  ],
};

describe("executeAskUser", () => {
  it("passes cleaned questions to the handler and returns its answer", async () => {
    const seen: AskQuestion[][] = [];
    const result = await executeAskUser(
      { questions: [{ ...approach, header: "  Fix ", options: [...(approach.options ?? []), { label: " " }] }] },
      async (questions) => {
        seen.push(questions);
        return "User answers:\n- How should I fix it?: Patch the path code";
      },
    );
    expect(seen[0][0].header).toBe("Fix");
    expect(seen[0][0].options).toHaveLength(2);
    expect(seen[0][0].multiSelect).toBe(false);
    expect(result).toEqual({ success: true, output: "User answers:\n- How should I fix it?: Patch the path code" });
  });

  it("rejects empty, too many, or over-optioned questions", async () => {
    expect((await executeAskUser({ questions: [] })).error).toMatch(/questions is required/);
    expect((await executeAskUser({ questions: [{ question: " " }] })).error).toMatch(/question is required/);
    const five = Array.from({ length: 5 }, (_, i) => ({ question: `Q${i}?` }));
    expect((await executeAskUser({ questions: five })).error).toMatch(/at most 4/);
    const options = Array.from({ length: 5 }, (_, i) => ({ label: `O${i}` }));
    expect((await executeAskUser({ questions: [{ question: "Q?", options }] })).error).toMatch(/at most 4/);
  });

  it("fails when the handler returns an empty answer", async () => {
    const result = await executeAskUser({ questions: [approach] }, async () => "   ");
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/empty answer/);
  });

  it("propagates handler errors", async () => {
    const result = await executeAskUser({ questions: [approach] }, async () => {
      throw new Error("ui closed");
    });
    expect(result).toEqual({ success: false, error: "ui closed" });
  });

  it.runIf(!process.stdin.isTTY)("falls back to a stated assumption in non-interactive runs", async () => {
    delete process.env.CORTEX_TUI;
    const result = await executeAskUser({ questions: [approach] });
    expect(result.success).toBe(true);
    expect(result.output).toContain("No user is available");
  });

  it("does not touch stdin while the interactive TUI owns it", async () => {
    process.env.CORTEX_TUI = "1";
    const result = await executeAskUser({ questions: [approach] });
    expect(result.output).toContain("interactive UI could not deliver");
  });
});

describe("typed answers (headless terminal)", () => {
  it("shows options with their descriptions", () => {
    expect(formatQuestionsText([approach])).toBe(
      "[Fix] The tests fail on Windows only. How should I fix it?\n" +
        "   1) Patch the path code - Use path.join everywhere; small change.\n" +
        "   2) Skip on Windows - Mark the 3 tests skipped on win32.",
    );
  });

  it("maps option numbers to labels and keeps free text", () => {
    expect(resolveTypedAnswer(approach, "2")).toBe("Skip on Windows");
    expect(resolveTypedAnswer(approach, "1,2")).toBe("1,2"); // single-select: not a pick
    expect(resolveTypedAnswer({ ...approach, multiSelect: true }, "1, 2")).toBe("Patch the path code, Skip on Windows");
    expect(resolveTypedAnswer(approach, "do both")).toBe("do both");
  });
});

describe("pairAskAnswers (chat record)", () => {
  const extras: AskQuestion = {
    question: "Which extras?",
    header: "Extras",
    options: [{ label: "A" }, { label: "B" }],
  };

  it("pairs each header with its answer", () => {
    const output = `User answers:\n- ${approach.question}: Skip on Windows\n- Which extras?: A, B`;
    expect(pairAskAnswers([approach, extras], output)).toEqual([
      { label: "Fix", answer: "Skip on Windows" },
      { label: "Extras", answer: "A, B" },
    ]);
  });

  it("shows a dismissal as the answer", () => {
    expect(pairAskAnswers([approach], "The user dismissed the question.")).toEqual([
      { label: "Fix", answer: "The user dismissed the question." },
    ]);
  });
});
