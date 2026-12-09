import { generateText, type ModelMessage } from "ai";
import { type LlmProvider, resolveModelRuntime } from "../llm/client";
import { containsEncryptedReasoning } from "./reasoning";

export interface CompactionSettings {
  reserveTokens: number;
  keepRecentTokens: number;
}

export interface CutPointResult {
  firstKeptIndex: number;
  turnStartIndex: number;
  isSplitTurn: boolean;
}

export interface PreparedCompaction {
  previousSummary?: string;
  messagesToSummarize: ModelMessage[];
  turnPrefixMessages: ModelMessage[];
  keptMessages: ModelMessage[];
  firstKeptIndex: number;
  isSplitTurn: boolean;
  tokensBefore: number;
  settings: CompactionSettings;
}

const TOOL_RESULT_MAX_CHARS = 2000;
const MIN_KEPT_TOKENS_ON_RETRY = 4000;
/**
 * Headroom kept below the window before compaction runs.
 *
 * chars/4 runs low on code and JSON, and the tool schemas used to be left out
 * of the estimate entirely. A flat 5% was the margin, and at 1,048,576 tokens
 * that is 52,428, less than those schemas cost: the estimate said the
 * conversation was under the trigger while the provider was sent 1,091,213
 * tokens and refused the request. The margin keeps an absolute cushion that
 * grows with the window, capped so a small model still compacts late rather
 * than early.
 */
const CONTEXT_SAFETY_RATIO = 0.05;
const CONTEXT_SAFETY_MIN_TOKENS = 80_000;
const CONTEXT_SAFETY_MAX_RATIO = 0.15;
const IMAGE_TOKEN_ESTIMATE = 1_600;

export const DEFAULT_RESERVE_TOKENS = 16_384;
export const DEFAULT_KEEP_RECENT_TOKENS = 20_000;
export const COMPACTION_SUMMARY_HEADER = "[Context checkpoint summary]";

const SUMMARIZATION_SYSTEM_PROMPT = `You are a context summarization assistant.

Do not continue the conversation. Do not answer any questions from the conversation.
Only output a structured checkpoint summary that another coding agent can use to continue the work.`;

const SUMMARIZATION_PROMPT = `The messages above are a conversation to summarize. Create a structured context checkpoint summary that another LLM will use to continue the work.

Use this exact format:

## Goal
[What the user is trying to accomplish]

## Constraints & Preferences
- [Requirements, preferences, or constraints]
- [(none) if none were mentioned]

## Progress
### Done
- [x] [Completed work]

### In Progress
- [ ] [Current work]

### Blocked
- [Any active blockers]

## Key Decisions
- **[Decision]**: [Rationale]

## Next Steps
1. [The next action to take]

## Critical Context
- [Important details needed to continue]
- [(none) if not applicable]

Keep it concise, but preserve exact file paths, function names, and error messages.`;

const UPDATE_SUMMARIZATION_PROMPT = `The messages above are new conversation messages to incorporate into the existing summary provided below.

Update the existing structured summary with new information. Rules:
- Preserve still-relevant information from the previous summary
- Add new progress, decisions, and critical context
- Move completed items from "In Progress" to "Done" when appropriate
- Update "Next Steps" based on the current state
- Preserve exact file paths, function names, and error messages

Use the exact same section structure as the existing summary format.`;

const TURN_PREFIX_SUMMARIZATION_PROMPT = `This is the early prefix of a single turn that was too large to keep in full. The recent suffix is still available.

Summarize only what is needed so another coding agent can understand the retained suffix.

Use this exact format:

## Original Request
[What the user asked for in this turn]

## Early Progress
- [Key work done before the kept suffix]

## Context For Suffix
- [Information needed to understand the kept recent messages]`;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function getTextParts(content: unknown): string[] {
  if (typeof content === "string") return [content];
  if (!Array.isArray(content)) return [];

  const parts: string[] = [];
  for (const part of content) {
    if (!isRecord(part)) continue;
    if (part.type === "text" && typeof part.text === "string") {
      parts.push(part.text);
      continue;
    }
    if (part.type === "reasoning" && typeof part.text === "string") {
      if (!containsEncryptedReasoning(part.text)) {
        parts.push(part.text);
      }
      continue;
    }
    if (part.type === "reasoning" && typeof part.reasoning === "string") {
      if (!containsEncryptedReasoning(part.reasoning)) {
        parts.push(part.reasoning);
      }
    }
  }
  return parts;
}

function stringifyForSummary(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function truncateForSummary(text: string, maxChars = TOOL_RESULT_MAX_CHARS): string {
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}\n\n[... ${text.length - maxChars} more characters truncated]`;
}

function extractUserContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";

  const parts: string[] = [];
  for (const part of content) {
    if (!isRecord(part)) continue;
    if (part.type === "text" && typeof part.text === "string") {
      parts.push(part.text);
      continue;
    }
    if (part.type === "image") {
      parts.push("[Image]");
      continue;
    }
    if (part.type === "file") {
      const filename = typeof part.filename === "string" ? part.filename : null;
      parts.push(filename ? `[File: ${filename}]` : "[File]");
    }
  }
  return parts.join("\n");
}

function extractAssistantText(content: unknown): string {
  return getTextParts(content).join("\n");
}

function extractToolCallText(content: unknown): string[] {
  if (!Array.isArray(content)) return [];

  const toolCalls: string[] = [];
  for (const part of content) {
    if (!isRecord(part) || part.type !== "tool-call") continue;
    const toolName = typeof part.toolName === "string" ? part.toolName : "tool";
    const input = isRecord(part.input) ? part.input : {};
    const args = Object.entries(input)
      .map(([key, value]) => `${key}=${JSON.stringify(value)}`)
      .join(", ");
    toolCalls.push(`${toolName}(${args})`);
  }
  return toolCalls;
}

function extractToolResultText(content: unknown): string[] {
  if (!Array.isArray(content)) return [];

  const toolResults: string[] = [];
  for (const part of content) {
    if (!isRecord(part) || part.type !== "tool-result") continue;
    toolResults.push(truncateForSummary(stringifyForSummary(part.output)));
  }
  return toolResults;
}

export function createCompactionSummaryMessage(summary: string): ModelMessage {
  return {
    role: "system",
    content: `${COMPACTION_SUMMARY_HEADER}\n${summary.trim()}`,
  };
}

export function isCompactionSummaryMessage(message: ModelMessage | undefined): boolean {
  return message?.role === "system" && typeof message.content === "string"
    ? message.content.startsWith(COMPACTION_SUMMARY_HEADER)
    : false;
}

export function getCompactionSummaryText(message: ModelMessage | undefined): string | null {
  if (!isCompactionSummaryMessage(message) || typeof message?.content !== "string") {
    return null;
  }
  return message.content.slice(COMPACTION_SUMMARY_HEADER.length).trim();
}

function countImageParts(content: unknown): number {
  if (!Array.isArray(content)) return 0;
  return content.filter((part) => isRecord(part) && (part.type === "image" || part.type === "file")).length;
}

/** Tokens a tool output costs the model in full (the summary view truncates it). */
function estimateToolOutputTokens(output: unknown): number {
  if (typeof output === "string") return Math.ceil(output.length / 4);
  if (isRecord(output) && output.type === "content" && Array.isArray(output.value)) {
    let tokens = 0;
    for (const item of output.value) {
      if (isRecord(item) && item.type === "text" && typeof item.text === "string") {
        tokens += Math.ceil(item.text.length / 4);
      } else {
        tokens += IMAGE_TOKEN_ESTIMATE;
      }
    }
    return tokens;
  }
  return Math.ceil(toolOutputText(output).length / 4);
}

function estimateToolMessageTokens(content: unknown): number {
  if (!Array.isArray(content)) return 0;
  let tokens = 0;
  for (const part of content) {
    if (isRecord(part) && part.type === "tool-result") tokens += estimateToolOutputTokens(part.output);
  }
  return tokens;
}

export function estimateMessageTokens(message: ModelMessage): number {
  let chars = 0;
  let extraTokens = 0;

  switch (message.role) {
    case "user":
      chars += extractUserContent(message.content).length;
      extraTokens += countImageParts(message.content) * IMAGE_TOKEN_ESTIMATE;
      break;
    case "assistant":
      chars += extractAssistantText(message.content).length;
      chars += extractToolCallText(message.content).join("; ").length;
      break;
    case "tool":
      extraTokens += estimateToolMessageTokens(message.content);
      break;
    case "system":
      chars +=
        typeof message.content === "string" ? message.content.length : getTextParts(message.content).join("\n").length;
      break;
    default:
      chars += stringifyForSummary((message as { content?: unknown }).content).length;
      break;
  }

  return Math.ceil(chars / 4) + extraTokens;
}

export function estimateConversationTokens(
  systemPrompt: string,
  messages: ModelMessage[],
  inFlightText = "",
  extraTokens = 0,
): number {
  const systemTokens = Math.ceil((systemPrompt.length + inFlightText.length) / 4);
  return systemTokens + extraTokens + messages.reduce((sum, message) => sum + estimateMessageTokens(message), 0);
}

/**
 * Tokens the tool definitions cost on every request.
 *
 * These were not counted at all, and with three MCP servers connected that is
 * sixty schemas of descriptions and JSON in every prompt. `estimateToolSchemaTokens`
 * reads whatever shape the tool set has: the AI SDK's `inputSchema` (a zod
 * schema, serialized through `JSON.stringify` when it has a `jsonSchema` accessor)
 * or a plain object.
 */
export function estimateToolSchemaTokens(tools: Record<string, unknown>): number {
  let chars = 0;
  for (const [name, value] of Object.entries(tools)) {
    chars += name.length;
    if (!isRecord(value)) continue;
    if (typeof value.description === "string") chars += value.description.length;
    const schema = value.inputSchema ?? value.parameters;
    if (schema !== undefined) chars += safeSerialize(schema).length;
  }
  return Math.ceil(chars / 4);
}

function safeSerialize(value: unknown): string {
  try {
    // zod schemas expose their JSON form through a getter on `jsonSchema`.
    const json = isRecord(value) && "jsonSchema" in value ? (value as { jsonSchema?: unknown }).jsonSchema : value;
    return JSON.stringify(json) ?? "";
  } catch {
    return "";
  }
}

/**
 * How far the local estimate was from the provider's own count.
 *
 * Kept between 1 and 2: the provider counting more than we estimated is the
 * error worth correcting, while a count below our estimate is not proof that
 * the estimate is high (the transcript may have been replaced since), and a
 * runaway ratio would compact on every turn.
 */
export function calibrationRatio(measuredPromptTokens: number, estimatedTokens: number): number {
  if (measuredPromptTokens <= 0 || estimatedTokens <= 0) return 1;
  const ratio = measuredPromptTokens / estimatedTokens;
  if (!Number.isFinite(ratio)) return 1;
  return Math.min(2, Math.max(1, ratio));
}

export function shouldCompactContext(
  contextTokens: number,
  contextWindow: number,
  settings: CompactionSettings,
): boolean {
  return contextTokens > compactionTriggerTokens(contextWindow, settings);
}

/** Estimated size above which the conversation no longer safely fits the window. */
export function compactionTriggerTokens(contextWindow: number, settings: CompactionSettings): number {
  const ratioMargin = Math.floor(contextWindow * CONTEXT_SAFETY_RATIO);
  const absoluteMargin = Math.min(CONTEXT_SAFETY_MIN_TOKENS, Math.floor(contextWindow * CONTEXT_SAFETY_MAX_RATIO));
  const margin = Math.max(ratioMargin, absoluteMargin);
  return contextWindow - settings.reserveTokens - margin;
}

function toolOutputText(output: unknown): string {
  if (isRecord(output) && output.type === "content" && Array.isArray(output.value)) {
    return output.value
      .map((item) => (isRecord(item) && item.type === "text" && typeof item.text === "string" ? item.text : "[Image]"))
      .join("\n");
  }
  return stringifyForSummary(isRecord(output) && "value" in output ? output.value : output);
}

function shortenToolResultMessage(message: ModelMessage): { message: ModelMessage; saved: number } | null {
  if (message.role !== "tool" || !Array.isArray(message.content)) return null;
  let saved = 0;
  const content = (message.content as unknown[]).map((part) => {
    if (!isRecord(part) || part.type !== "tool-result") return part;
    const before = estimateToolOutputTokens(part.output);
    if (before * 4 <= TOOL_RESULT_MAX_CHARS) return part;
    const text = toolOutputText(part.output);
    const value = `${text.slice(0, TOOL_RESULT_MAX_CHARS)}\n\n[... ${Math.max(0, text.length - TOOL_RESULT_MAX_CHARS)} more characters removed to fit the context window. Run the tool again if you need the full output.]`;
    const output = { type: "text" as const, value };
    saved += before - estimateToolOutputTokens(output);
    return { ...part, output };
  });
  if (saved <= 0) return null;
  return { message: { ...message, content } as ModelMessage, saved };
}

/** What an old tool result is replaced with; the call itself stays in the history. */
export const CLEARED_TOOL_RESULT = "[Old tool result content cleared. Run the tool again if you need it.]";

/** Tools whose output can be fetched again, so an old copy is safe to clear. */
const CLEARABLE_TOOLS = new Set([
  "read_file",
  "bash",
  "grep",
  "glob",
  "web_fetch",
  "search_web",
  "search_x",
  "process_logs",
  "mcp_tool_search",
]);

function isClearable(toolName: unknown): boolean {
  return typeof toolName === "string" && (CLEARABLE_TOOLS.has(toolName) || toolName.startsWith("mcp_"));
}

function isCleared(output: unknown): boolean {
  return isRecord(output) && isRecord(output.value) && output.value.output === CLEARED_TOOL_RESULT;
}

/**
 * Replace old, re-fetchable tool results with a short note (Cortex Desktop's
 * micro-compaction). Walking back from the newest, results are kept whole until
 * `keepTokens` of tool output; older ones are cleared. Nothing changes until
 * clearing would free at least `minClearTokens`, because every clear changes
 * the start of the history and costs one prompt-cache miss. Returns null when
 * nothing changed.
 */
export function clearOldToolResults(
  messages: ModelMessage[],
  options: { keepTokens?: number; minClearTokens?: number } = {},
): ModelMessage[] | null {
  const keepTokens = options.keepTokens ?? 40_000;
  const minClearTokens = options.minClearTokens ?? 20_000;
  let kept = 0;
  let freed = 0;
  const clear = new Set<string>();

  for (let i = messages.length - 1; i >= 0; i--) {
    const message = messages[i];
    if (message?.role !== "tool" || !Array.isArray(message.content)) continue;
    const parts = message.content as unknown[];
    for (let j = parts.length - 1; j >= 0; j--) {
      const part = parts[j];
      if (!isRecord(part) || part.type !== "tool-result" || !isClearable(part.toolName) || isCleared(part.output)) {
        continue;
      }
      const tokens = estimateToolOutputTokens(part.output);
      // The newest result always stays, however large: it is what the model is working on.
      if (kept === 0 || kept + tokens <= keepTokens) {
        kept += tokens;
      } else {
        clear.add(String(part.toolCallId));
        freed += tokens;
      }
    }
  }
  if (freed < minClearTokens) return null;

  return messages.map((message) => {
    if (message.role !== "tool" || !Array.isArray(message.content)) return message;
    let changed = false;
    const content = (message.content as unknown[]).map((part) => {
      if (!isRecord(part) || part.type !== "tool-result" || !clear.has(String(part.toolCallId))) return part;
      changed = true;
      return { ...part, output: { type: "json", value: { success: true, output: CLEARED_TOOL_RESULT } } };
    });
    return changed ? ({ ...message, content } as ModelMessage) : message;
  });
}

/**
 * Shortens older tool results, oldest first, until the estimate fits under
 * `targetTokens`. Runs between the tool steps of one turn, where full
 * compaction cannot. Returns null when nothing had to change.
 */
export function shrinkToolResultsToFit(
  systemPrompt: string,
  messages: ModelMessage[],
  targetTokens: number,
  keepRecentTokens: number,
): ModelMessage[] | null {
  let total = estimateConversationTokens(systemPrompt, messages);
  if (total <= targetTokens) return null;

  let protectedFrom = messages.length;
  let recent = 0;
  while (protectedFrom > 0 && recent < keepRecentTokens) {
    protectedFrom--;
    recent += estimateMessageTokens(messages[protectedFrom]);
  }

  const result = [...messages];
  let changed = false;
  // Older results first; the latest message stays whole as a last resort.
  const order = [
    ...Array.from({ length: protectedFrom }, (_, i) => i),
    ...Array.from({ length: Math.max(0, messages.length - 1 - protectedFrom) }, (_, i) => protectedFrom + i),
  ];
  for (const index of order) {
    if (total <= targetTokens) break;
    const shortened = shortenToolResultMessage(result[index]);
    if (!shortened) continue;
    result[index] = shortened.message;
    total -= shortened.saved;
    changed = true;
  }
  return changed ? result : null;
}

/**
 * Force a transcript under `targetTokens` when compaction could not split it.
 *
 * `prepareCompaction` returns null when the whole conversation fits inside
 * `keepRecentTokens`, which is the normal shape of one long turn. The retry
 * then re-sent the identical oversized request and the provider error reached
 * the screen. This is the last resort: clear old results, then shorten every
 * tool result including the newest one. Returns null only when the transcript
 * holds nothing that can be shortened.
 */
export function forceFitMessages(
  systemPrompt: string,
  messages: ModelMessage[],
  targetTokens: number,
): ModelMessage[] | null {
  let current = messages;
  let changed = false;

  const cleared = clearOldToolResults(current, { keepTokens: 0, minClearTokens: 0 });
  if (cleared) {
    current = cleared;
    changed = true;
  }

  let total = estimateConversationTokens(systemPrompt, current);
  if (total <= targetTokens) return changed ? current : null;

  const result = [...current];
  for (let index = result.length - 1; index >= 0 && total > targetTokens; index--) {
    const shortened = shortenToolResultMessage(result[index]);
    if (!shortened) continue;
    result[index] = shortened.message;
    total -= shortened.saved;
    changed = true;
  }
  return changed ? result : null;
}

function isValidCutPoint(message: ModelMessage): boolean {
  return message.role !== "tool";
}

function findTurnStartIndex(messages: ModelMessage[], entryIndex: number, startIndex: number): number {
  for (let i = entryIndex; i >= startIndex; i--) {
    if (messages[i]?.role === "user") {
      return i;
    }
  }
  return -1;
}

export function findCutPoint(messages: ModelMessage[], startIndex: number, keepRecentTokens: number): CutPointResult {
  const cutPoints: number[] = [];
  for (let i = startIndex; i < messages.length; i++) {
    if (isValidCutPoint(messages[i])) {
      cutPoints.push(i);
    }
  }

  if (cutPoints.length === 0) {
    return { firstKeptIndex: startIndex, turnStartIndex: -1, isSplitTurn: false };
  }

  let accumulatedTokens = 0;
  let cutIndex = cutPoints[0];

  for (let i = messages.length - 1; i >= startIndex; i--) {
    accumulatedTokens += estimateMessageTokens(messages[i]);
    if (accumulatedTokens >= keepRecentTokens) {
      cutIndex = cutPoints.find((index) => index >= i) ?? cutPoints[cutPoints.length - 1];
      break;
    }
  }

  const cutMessage = messages[cutIndex];
  const isUserMessage = cutMessage?.role === "user";
  const turnStartIndex = isUserMessage ? -1 : findTurnStartIndex(messages, cutIndex, startIndex);

  return {
    firstKeptIndex: cutIndex,
    turnStartIndex,
    isSplitTurn: !isUserMessage && turnStartIndex !== -1,
  };
}

export function prepareCompaction(
  messages: ModelMessage[],
  systemPrompt: string,
  settings: CompactionSettings,
): PreparedCompaction | null {
  const previousSummary = getCompactionSummaryText(messages[0]) ?? undefined;
  const boundaryStart = previousSummary ? 1 : 0;
  if (boundaryStart >= messages.length) {
    return null;
  }

  const cutPoint = findCutPoint(messages, boundaryStart, settings.keepRecentTokens);
  const historyEnd = cutPoint.isSplitTurn ? cutPoint.turnStartIndex : cutPoint.firstKeptIndex;
  const messagesToSummarize = messages.slice(boundaryStart, Math.max(boundaryStart, historyEnd));
  const turnPrefixMessages = cutPoint.isSplitTurn
    ? messages.slice(cutPoint.turnStartIndex, cutPoint.firstKeptIndex)
    : [];
  const keptMessages = messages.slice(cutPoint.firstKeptIndex);
  const tokensBefore = estimateConversationTokens(systemPrompt, messages);

  if (keptMessages.length === 0) {
    return null;
  }

  if (messagesToSummarize.length === 0 && turnPrefixMessages.length === 0) {
    return null;
  }

  return {
    previousSummary,
    messagesToSummarize,
    turnPrefixMessages,
    keptMessages,
    firstKeptIndex: cutPoint.firstKeptIndex,
    isSplitTurn: cutPoint.isSplitTurn,
    tokensBefore,
    settings,
  };
}

export function relaxCompactionSettings(settings: CompactionSettings): CompactionSettings {
  return {
    ...settings,
    keepRecentTokens: Math.max(MIN_KEPT_TOKENS_ON_RETRY, Math.floor(settings.keepRecentTokens / 2)),
  };
}

export function serializeConversation(messages: ModelMessage[]): string {
  const parts: string[] = [];

  for (const message of messages) {
    if (isCompactionSummaryMessage(message)) {
      const summary = getCompactionSummaryText(message);
      if (summary) {
        parts.push(`[Previous summary]: ${summary}`);
      }
      continue;
    }

    if (message.role === "user") {
      const content = extractUserContent(message.content).trim();
      if (content) parts.push(`[User]: ${content}`);
      continue;
    }

    if (message.role === "assistant") {
      const text = extractAssistantText(message.content).trim();
      const toolCalls = extractToolCallText(message.content);
      if (text) parts.push(`[Assistant]: ${text}`);
      if (toolCalls.length > 0) parts.push(`[Assistant tool calls]: ${toolCalls.join("; ")}`);
      continue;
    }

    if (message.role === "tool") {
      const results = extractToolResultText(message.content);
      for (const result of results) {
        if (result.trim()) parts.push(`[Tool result]: ${result}`);
      }
      continue;
    }

    if (message.role === "system") {
      const content =
        typeof message.content === "string" ? message.content.trim() : getTextParts(message.content).join("\n").trim();
      if (content) parts.push(`[System]: ${content}`);
    }
  }

  return parts.join("\n\n");
}

async function summarizeConversation(
  provider: LlmProvider,
  modelId: string,
  messages: ModelMessage[],
  reserveTokens: number,
  customInstructions?: string,
  previousSummary?: string,
  promptOverride?: string,
  signal?: AbortSignal,
): Promise<string> {
  const serialized = serializeConversation(messages);
  const promptParts = [serialized];

  if (previousSummary) {
    promptParts.push(`Existing summary:\n${previousSummary}`);
  }

  const basePrompt = promptOverride ?? (previousSummary ? UPDATE_SUMMARIZATION_PROMPT : SUMMARIZATION_PROMPT);
  promptParts.push(basePrompt);

  if (customInstructions?.trim()) {
    promptParts.push(`Additional focus: ${customInstructions.trim()}`);
  }

  const runtime = resolveModelRuntime(provider, modelId);
  const { text } = await generateText({
    model: runtime.model,
    system: SUMMARIZATION_SYSTEM_PROMPT,
    prompt: promptParts.filter(Boolean).join("\n\n"),
    abortSignal: signal,
    maxRetries: 0,
    temperature: 0.2,
    ...(runtime.modelInfo?.supportsMaxOutputTokens === false
      ? {}
      : { maxOutputTokens: Math.max(512, Math.floor(reserveTokens * 0.8)) }),
  });

  return text.trim();
}

export async function generateCompactionSummary(
  provider: LlmProvider,
  modelId: string,
  preparation: PreparedCompaction,
  customInstructions?: string,
  signal?: AbortSignal,
): Promise<string> {
  const { messagesToSummarize, turnPrefixMessages, isSplitTurn, previousSummary, settings } = preparation;

  if (isSplitTurn && turnPrefixMessages.length > 0) {
    const [historySummary, prefixSummary] = await Promise.all([
      messagesToSummarize.length > 0
        ? summarizeConversation(
            provider,
            modelId,
            messagesToSummarize,
            settings.reserveTokens,
            customInstructions,
            previousSummary,
            undefined,
            signal,
          )
        : Promise.resolve(previousSummary?.trim() || ""),
      summarizeConversation(
        provider,
        modelId,
        turnPrefixMessages,
        settings.reserveTokens,
        undefined,
        undefined,
        TURN_PREFIX_SUMMARIZATION_PROMPT,
        signal,
      ),
    ]);

    if (historySummary && prefixSummary) {
      return `${historySummary}\n\n---\n\n${prefixSummary}`;
    }
    return (historySummary || prefixSummary).trim();
  }

  return summarizeConversation(
    provider,
    modelId,
    messagesToSummarize,
    settings.reserveTokens,
    customInstructions,
    previousSummary,
    undefined,
    signal,
  );
}
