import type { ModelMessage } from "ai";

/**
 * When each message of a finished turn happened.
 *
 * The SDK hands back a multi-step turn as one list of messages, with no times.
 * Every step adds one assistant message (its text and tool calls) and, when
 * tools ran, one tool message with their results; both are done when the step
 * finishes. So the n-th assistant message, and the tool message after it, take
 * the n-th step's finish time. Anything without a recorded step gets `fallback`.
 */
export function stepTimesForMessages(messages: ModelMessage[], stepEndedAt: Date[], fallback: Date): Date[] {
  let step = -1;
  return messages.map((message) => {
    if (message.role === "assistant") step++;
    return stepEndedAt[Math.max(0, step)] ?? fallback;
  });
}
