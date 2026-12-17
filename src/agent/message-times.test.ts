import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { stepTimesForMessages } from "./message-times";

const at = (s: number) => new Date(2026, 0, 1, 0, 0, s);
const assistant = (text: string): ModelMessage => ({ role: "assistant", content: text });
const tool: ModelMessage = { role: "tool", content: [] };

describe("stepTimesForMessages", () => {
  it("gives each step's assistant and tool message that step's finish time", () => {
    const messages = [assistant("reading"), tool, assistant("again"), tool, assistant("done")];
    expect(stepTimesForMessages(messages, [at(2), at(5), at(9)], at(10))).toEqual([at(2), at(2), at(5), at(5), at(9)]);
  });

  it("falls back when a step has no recorded time", () => {
    expect(stepTimesForMessages([assistant("a"), tool, assistant("b")], [at(1)], at(7))).toEqual([at(1), at(1), at(7)]);
    expect(stepTimesForMessages([assistant("a")], [], at(7))).toEqual([at(7)]);
  });
});
