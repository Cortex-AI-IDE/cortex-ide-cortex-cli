import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { CLEARED_TOOL_RESULT, clearOldToolResults } from "./compaction";

let id = 0;
/** One tool call plus its result, `chars` of output. */
function exchange(toolName: string, chars: number): ModelMessage[] {
  const toolCallId = `c${++id}`;
  return [
    { role: "assistant", content: [{ type: "tool-call", toolCallId, toolName, input: {} }] },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId,
          toolName,
          output: { type: "json", value: { success: true, output: "x".repeat(chars) } },
        },
      ],
    },
  ] as ModelMessage[];
}
const outputOf = (m: ModelMessage) =>
  ((m.content as unknown as { output: { value: { output: string } } }[])[0]?.output.value.output ?? "") as string;
const results = (messages: ModelMessage[]) => messages.filter((m) => m.role === "tool").map(outputOf);

describe("clearOldToolResults", () => {
  it("always keeps the newest result, even one bigger than the budget", () => {
    const messages = [
      { role: "user", content: "go" },
      ...exchange("read_file", 400_000),
      ...exchange("read_file", 400_000),
    ] as ModelMessage[];
    const out = results(
      clearOldToolResults(messages, { keepTokens: 40_000, minClearTokens: 20_000 }) as ModelMessage[],
    );
    expect(out[0]).toBe(CLEARED_TOOL_RESULT);
    expect(out[1]?.length).toBe(400_000);
  });

  it("does nothing while recent tool output fits the keep budget", () => {
    const messages = [{ role: "user", content: "go" }, ...exchange("read_file", 40_000)] as ModelMessage[];
    expect(clearOldToolResults(messages, { keepTokens: 40_000, minClearTokens: 20_000 })).toBeNull();
  });

  it("clears the oldest results beyond the budget and keeps the recent ones whole", () => {
    const messages = [
      { role: "user", content: "go" },
      ...exchange("read_file", 60_000), // ~15k tokens, oldest
      ...exchange("bash", 60_000),
      ...exchange("grep", 60_000),
      ...exchange("read_file", 60_000), // newest
    ] as ModelMessage[];
    const cleared = clearOldToolResults(messages, { keepTokens: 40_000, minClearTokens: 20_000 });
    expect(cleared).not.toBeNull();
    const out = results(cleared as ModelMessage[]);
    expect(out[0]).toBe(CLEARED_TOOL_RESULT);
    expect(out[1]).toBe(CLEARED_TOOL_RESULT);
    expect(out[2]?.length).toBe(60_000);
    expect(out[3]?.length).toBe(60_000);
    // The tool call ids and order are unchanged, so the history stays valid.
    expect((cleared as ModelMessage[]).map((m) => m.role)).toEqual(messages.map((m) => m.role));
  });

  it("waits until clearing frees enough to be worth breaking the cache", () => {
    const messages = [
      { role: "user", content: "go" },
      ...exchange("read_file", 20_000), // ~5k tokens
      ...exchange("read_file", 160_000), // ~40k tokens
    ] as ModelMessage[];
    expect(clearOldToolResults(messages, { keepTokens: 40_000, minClearTokens: 20_000 })).toBeNull();
  });

  it("never clears results of tools it should keep (skills, delegations, edits)", () => {
    const messages = [
      { role: "user", content: "go" },
      ...exchange("skill", 100_000),
      ...exchange("task", 100_000),
      ...exchange("read_file", 100_000),
      ...exchange("read_file", 100_000),
      ...exchange("read_file", 100_000),
    ] as ModelMessage[];
    const out = results(
      clearOldToolResults(messages, { keepTokens: 40_000, minClearTokens: 20_000 }) as ModelMessage[],
    );
    expect(out[0]?.length).toBe(100_000);
    expect(out[1]?.length).toBe(100_000);
    expect(out[2]).toBe(CLEARED_TOOL_RESULT);
  });

  it("clears MCP tool results too", () => {
    const messages = [
      { role: "user", content: "go" },
      ...exchange("mcp_github__list_issues", 100_000),
      ...exchange("read_file", 100_000),
      ...exchange("read_file", 100_000),
    ] as ModelMessage[];
    const out = results(
      clearOldToolResults(messages, { keepTokens: 40_000, minClearTokens: 20_000 }) as ModelMessage[],
    );
    expect(out[0]).toBe(CLEARED_TOOL_RESULT);
  });

  it("leaves already-cleared results alone and does not count them", () => {
    const messages = [
      { role: "user", content: "go" },
      ...exchange("read_file", 100_000),
      ...exchange("read_file", 100_000),
      ...exchange("read_file", 100_000),
    ] as ModelMessage[];
    const once = clearOldToolResults(messages, { keepTokens: 40_000, minClearTokens: 20_000 }) as ModelMessage[];
    expect(clearOldToolResults(once, { keepTokens: 40_000, minClearTokens: 20_000 })).toBeNull();
  });
});
