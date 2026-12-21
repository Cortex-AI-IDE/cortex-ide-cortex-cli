import type { ModelMessage, ToolCallPart, ToolResultPart } from "ai";

/**
 * Reconstruct the messages of a failed attempt so the next turn knows which
 * tools already ran and what they returned. Sealed steps are kept as-is; the
 * in-flight step keeps only call/result pairs, so history never orphans a
 * tool_call (which would break the next provider request).
 */
export function failedAttemptMessages(input: {
  sealedSteps: ModelMessage[];
  stepCalls: ToolCallPart[];
  stepResults: ToolResultPart[];
  assistantText: string;
}): ModelMessage[] {
  const messages: ModelMessage[] = [...input.sealedSteps];
  const pairedCalls = input.stepCalls.filter((call) =>
    input.stepResults.some((result) => result.toolCallId === call.toolCallId),
  );
  const pairedResults = input.stepResults.filter((result) =>
    input.stepCalls.some((call) => call.toolCallId === result.toolCallId),
  );
  if (pairedCalls.length > 0 && pairedResults.length > 0) {
    messages.push({ role: "assistant", content: pairedCalls });
    messages.push({ role: "tool", content: pairedResults });
  }
  if (input.assistantText.trim()) {
    messages.push({ role: "assistant", content: input.assistantText });
  }
  return messages;
}
