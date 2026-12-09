import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { buildEffectiveTranscript, type PersistedCompaction } from "../storage/transcript-view";
import {
  COMPACTION_SUMMARY_HEADER,
  calibrationRatio,
  compactionTriggerTokens,
  createCompactionSummaryMessage,
  estimateConversationTokens,
  estimateMessageTokens,
  estimateToolSchemaTokens,
  findCutPoint,
  forceFitMessages,
  prepareCompaction,
  serializeConversation,
  shouldCompactContext,
  shrinkToolResultsToFit,
} from "./compaction";

function user(text: string): ModelMessage {
  return { role: "user", content: text } as ModelMessage;
}

function assistantText(text: string): ModelMessage {
  return {
    role: "assistant",
    content: [{ type: "text", text }],
  } as ModelMessage;
}

function assistantToolCall(toolCallId: string, toolName: string, input: Record<string, unknown> = {}): ModelMessage {
  return {
    role: "assistant",
    content: [{ type: "tool-call", toolCallId, toolName, input }],
  } as ModelMessage;
}

function toolResult(toolCallId: string, toolName: string, output: unknown): ModelMessage {
  return {
    role: "tool",
    content: [{ type: "tool-result", toolCallId, toolName, output }],
  } as ModelMessage;
}

describe("compaction helpers", () => {
  it("triggers when context exceeds the reserve plus a margin that scales with the window", () => {
    const settings = { reserveTokens: 100, keepRecentTokens: 40 };

    // 1,000 tokens: 5% (50) beats the 15% cap of 150, so the margin is 150.
    expect(compactionTriggerTokens(1000, settings)).toBe(750);
    expect(shouldCompactContext(751, 1000, settings)).toBe(true);
    expect(shouldCompactContext(750, 1000, settings)).toBe(false);
  });

  it("keeps an absolute cushion on a very large window", () => {
    const settings = { reserveTokens: 16_384, keepRecentTokens: 20_000 };

    // 5% of 1,048,576 is 52,428, which no longer covers the tool schemas that
    // ride on every request. The margin grows to 80,000 here.
    expect(compactionTriggerTokens(1_048_576, settings)).toBe(1_048_576 - 16_384 - 80_000);
  });

  it("counts tool results at full size, not the 2,000-character summary view", () => {
    const big = toolResult("call-1", "read_file", { type: "text", value: "x".repeat(40_000) });
    expect(estimateMessageTokens(big)).toBe(10_000);
  });

  it("shortens older tool results until the conversation fits", () => {
    const messages = [
      user("index the project"),
      assistantToolCall("call-1", "read_file", { path: "a.ts" }),
      toolResult("call-1", "read_file", { type: "text", value: "a".repeat(40_000) }),
      assistantToolCall("call-2", "read_file", { path: "b.ts" }),
      toolResult("call-2", "read_file", { type: "text", value: "b".repeat(40_000) }),
    ];
    const before = estimateConversationTokens("", messages);
    const fitted = shrinkToolResultsToFit("", messages, 12_000, 100);

    expect(before).toBeGreaterThan(20_000);
    expect(fitted).not.toBeNull();
    expect(estimateConversationTokens("", fitted ?? [])).toBeLessThanOrEqual(12_000);
    // The oldest result goes first; the latest one stays whole.
    expect(estimateMessageTokens(fitted?.[2] as ModelMessage)).toBeLessThan(1_000);
    expect(fitted?.[4]).toBe(messages[4]);
    expect(shrinkToolResultsToFit("", messages, 1_000_000, 100)).toBeNull();
  });

  it("never selects a tool-result message as the cut point", () => {
    const messages = [
      user("inspect this file"),
      assistantToolCall("call-1", "read_file", { path: "src/index.ts" }),
      toolResult("call-1", "read_file", "x".repeat(400)),
      assistantText("I found the relevant section."),
      user("continue"),
    ];

    const cutPoint = findCutPoint(messages, 0, 130);

    expect(cutPoint.firstKeptIndex).not.toBe(2);
    expect(messages[cutPoint.firstKeptIndex]?.role).not.toBe("tool");
  });

  it("detects split turns and captures the turn prefix for summarization", () => {
    const messages = [
      user("Refactor the session loader."),
      assistantText("a".repeat(320)),
      assistantText("recent status update"),
    ];

    const preparation = prepareCompaction(messages, "system prompt", {
      reserveTokens: 100,
      keepRecentTokens: 5,
    });

    expect(preparation).not.toBeNull();
    expect(preparation?.isSplitTurn).toBe(true);
    expect(preparation?.messagesToSummarize).toHaveLength(0);
    expect(preparation?.turnPrefixMessages).toHaveLength(2);
    expect(preparation?.keptMessages).toHaveLength(1);
  });

  it("excludes the previous summary message from new compaction input", () => {
    const messages = [
      createCompactionSummaryMessage("Earlier work"),
      user("Handle migration edge cases"),
      assistantText("I added the table and loader changes."),
      user("Now wire the retry path"),
    ];

    const preparation = prepareCompaction(messages, "system prompt", {
      reserveTokens: 100,
      keepRecentTokens: 4,
    });

    expect(preparation).not.toBeNull();
    expect(preparation?.previousSummary).toBe("Earlier work");
    expect(preparation?.messagesToSummarize[0]).toEqual(user("Handle migration edge cases"));
    expect(preparation?.messagesToSummarize.some((message) => message.role === "system")).toBe(false);
  });

  it("serializes tool results with truncation markers", () => {
    const transcript = serializeConversation([user("Read the output"), toolResult("call-1", "bash", "x".repeat(2105))]);

    expect(transcript).toContain("[Tool result]:");
    expect(transcript).toContain("more characters truncated");
  });

  it("builds the effective transcript from the latest persisted checkpoint", () => {
    const rawMessages = [
      user("old request"),
      assistantText("old answer"),
      user("new request"),
      assistantText("new answer"),
      user("latest request"),
    ];
    const seqs = [1, 2, 3, 4, 5];
    const timestamps = seqs.map((seq) => new Date(`2026-03-20T00:00:0${seq}.000Z`));
    const checkpoint: PersistedCompaction = {
      firstKeptSeq: 4,
      summary: "Summarized old work",
      tokensBefore: 1234,
      createdAt: new Date("2026-03-20T00:00:10.000Z"),
    };

    const transcript = buildEffectiveTranscript(rawMessages, seqs, timestamps, checkpoint);

    expect(transcript.messages).toHaveLength(3);
    expect(transcript.seqs).toEqual([null, 4, 5]);
    expect(transcript.messages[0]).toEqual(createCompactionSummaryMessage("Summarized old work"));
    expect(
      transcript.messages[0]?.role === "system" && typeof transcript.messages[0].content === "string"
        ? transcript.messages[0].content
        : "",
    ).toContain(COMPACTION_SUMMARY_HEADER);
  });
});

/**
 * The estimate decides when to compact, so every token it misses is a token the
 * provider counts and we do not. Three misses were reported together: tool
 * schemas are resent on every request and were not counted at all, `chars / 4`
 * runs low on JSON and code, and the fixed 5% margin is smaller than that error
 * on a 1M window. The conversation was compacted at an estimated 950k while the
 * provider was sent 1,091,213 tokens and rejected it.
 */
describe("context estimate coverage", () => {
  it("counts the tool schemas that are sent with every request", () => {
    const tools = {
      read_file: {
        description: "Read a file from disk and return its contents with line numbers.",
        inputSchema: { type: "object", properties: { path: { type: "string" }, limit: { type: "number" } } },
      },
      bash: {
        description: "Run a shell command in the project directory and return its output.",
        inputSchema: { type: "object", properties: { command: { type: "string" } } },
      },
    };

    const tokens = estimateToolSchemaTokens(tools);

    expect(tokens).toBeGreaterThan(50);
    expect(estimateToolSchemaTokens({})).toBe(0);
  });

  it("adds the tool schemas to the conversation total", () => {
    const messages = [user("hello")];
    const withoutTools = estimateConversationTokens("system", messages);
    const withTools = estimateConversationTokens("system", messages, "", 4_000);

    expect(withTools - withoutTools).toBe(4_000);
  });

  it("scales the estimate by what the provider actually counted", () => {
    // Estimated 100k, provider said 115k: later estimates were 15% low.
    expect(calibrationRatio(115_000, 100_000)).toBeCloseTo(1.15, 5);
    // A provider count below the estimate is not evidence the estimate is high.
    expect(calibrationRatio(90_000, 100_000)).toBe(1);
    // A wild ratio means the baseline was measured before the transcript was
    // replaced (a compaction), so it is not comparable.
    expect(calibrationRatio(1_000_000, 100_000)).toBe(2);
    expect(calibrationRatio(0, 0)).toBe(1);
  });

  it("fits a transcript that compaction could not split", () => {
    // Nothing older than `keepRecentTokens` to summarize, so prepareCompaction
    // returns null and the retry used to re-send the identical oversized
    // request: this is the shape that reached the provider error.
    const messages = [
      user("read both files"),
      assistantToolCall("call-1", "read_file", { path: "a.ts" }),
      toolResult("call-1", "read_file", { type: "text", value: "a".repeat(200_000) }),
      assistantToolCall("call-2", "read_file", { path: "b.ts" }),
      toolResult("call-2", "read_file", { type: "text", value: "b".repeat(200_000) }),
    ];
    expect(prepareCompaction(messages, "system", { reserveTokens: 100, keepRecentTokens: 10_000_000 })).toBeNull();

    const fitted = forceFitMessages("system", messages, 20_000);

    expect(fitted).not.toBeNull();
    expect(estimateConversationTokens("system", fitted ?? [])).toBeLessThan(
      estimateConversationTokens("system", messages),
    );
  });
});
