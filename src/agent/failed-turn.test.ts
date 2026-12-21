import type { ModelMessage, ToolCallPart, ToolResultPart } from "ai";
import { describe, expect, it } from "vitest";
import { failedAttemptMessages } from "./failed-turn";

function call(id: string): ToolCallPart {
  return { type: "tool-call", toolCallId: id, toolName: "bash", input: { command: "echo hi" } };
}

function result(id: string): ToolResultPart {
  return { type: "tool-result", toolCallId: id, toolName: "bash", output: { type: "json", value: { success: true } } };
}

describe("failedAttemptMessages", () => {
  const empty = { sealedSteps: [], stepCalls: [], stepResults: [], assistantText: "" };

  it("returns nothing for an attempt that showed and ran nothing", () => {
    expect(failedAttemptMessages(empty)).toEqual([]);
  });

  it("keeps sealed steps and pairs the in-flight step's calls with results", () => {
    const sealed: ModelMessage[] = [
      { role: "assistant", content: [call("a")] },
      { role: "tool", content: [result("a")] },
    ];
    const messages = failedAttemptMessages({
      sealedSteps: sealed,
      stepCalls: [call("b")],
      stepResults: [result("b")],
      assistantText: "",
    });

    expect(messages).toHaveLength(4);
    expect(messages[2]).toEqual({ role: "assistant", content: [call("b")] });
    expect(messages[3]).toEqual({ role: "tool", content: [result("b")] });
  });

  it("drops an unpaired tool call so history never orphans it", () => {
    const messages = failedAttemptMessages({
      ...empty,
      stepCalls: [call("a"), call("b")],
      stepResults: [result("a")],
    });

    expect(messages).toHaveLength(2);
    const assistant = messages[0] as { role: string; content: ToolCallPart[] };
    expect(assistant.content.map((c) => c.toolCallId)).toEqual(["a"]);
  });

  it("drops a result whose call never streamed", () => {
    const messages = failedAttemptMessages({ ...empty, stepResults: [result("ghost")] });
    expect(messages).toEqual([]);
  });

  it("appends partial assistant text after the tool record", () => {
    const messages = failedAttemptMessages({
      ...empty,
      stepCalls: [call("a")],
      stepResults: [result("a")],
      assistantText: "partial answer",
    });

    expect(messages).toHaveLength(3);
    expect(messages[2]).toEqual({ role: "assistant", content: "partial answer" });
  });

  it("ignores whitespace-only text", () => {
    expect(failedAttemptMessages({ ...empty, assistantText: "  \n " })).toEqual([]);
  });
});
