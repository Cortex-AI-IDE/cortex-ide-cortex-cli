import { afterEach, describe, expect, it } from "vitest";
import { executeAskUser } from "./ask-user";

const originalTui = process.env.CORTEX_TUI;

afterEach(() => {
  if (originalTui === undefined) delete process.env.CORTEX_TUI;
  else process.env.CORTEX_TUI = originalTui;
});

describe("executeAskUser", () => {
  it("asks through an injected handler and returns the answer", async () => {
    const seen: { question: string; options?: string[] }[] = [];
    const result = await executeAskUser(
      { question: "Which approach?", options: ["A", "B"] },
      async (question, options) => {
        seen.push({ question, options });
        return "A";
      },
    );
    expect(seen).toEqual([{ question: "Which approach?", options: ["A", "B"] }]);
    expect(result.success).toBe(true);
    expect(result.output).toBe("User answer: A");
  });

  it("fails when the handler returns an empty answer", async () => {
    const result = await executeAskUser({ question: "Pick one" }, async () => "   ");
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/empty answer/);
  });

  it("propagates handler errors", async () => {
    const result = await executeAskUser({ question: "Pick one" }, async () => {
      throw new Error("ui closed");
    });
    expect(result.success).toBe(false);
    expect(result.error).toBe("ui closed");
  });

  it.runIf(!process.stdin.isTTY)("falls back to a stated assumption in non-interactive runs", async () => {
    delete process.env.CORTEX_TUI;
    const result = await executeAskUser({ question: "Pick one" });
    expect(result.success).toBe(true);
    expect(result.output).toContain("No user is available");
    expect(result.output).toContain("Make a reasonable assumption");
  });

  it("does not touch stdin while the interactive TUI owns it", async () => {
    process.env.CORTEX_TUI = "1";
    const result = await executeAskUser({ question: "Pick one" });
    expect(result.success).toBe(true);
    expect(result.output).toContain("interactive UI could not deliver");
  });

  it("requires a question", async () => {
    const result = await executeAskUser({ question: " " });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/question is required/);
  });
});
