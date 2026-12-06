import type { ModelMessage, ToolSet } from "ai";

/**
 * Per-turn context goes on the latest user message of the request, not in the
 * system prompt.
 *
 * Providers reuse cached work only while the start of the prompt is identical
 * (DeepSeek, OpenAI and xAI do this automatically). Anything in the system
 * prompt that changes per turn, like skills ranked against the latest request,
 * made every turn a cache miss: the provider re-read the whole conversation
 * before answering. The stored history is never changed, so the next turn's
 * request starts with exactly the bytes this one sent.
 */
export function withTurnContext(messages: ModelMessage[], context: string): ModelMessage[] {
  if (!context) return messages;
  let index = -1;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i]?.role === "user") {
      index = i;
      break;
    }
  }
  if (index < 0) return messages;

  const message = messages[index] as Extract<ModelMessage, { role: "user" }>;
  const content =
    typeof message.content === "string"
      ? `${message.content}\n\n${context}`
      : [...message.content, { type: "text" as const, text: context }];
  const next = [...messages];
  next[index] = { ...message, content } as ModelMessage;
  return next;
}

const EPHEMERAL = { anthropic: { cacheControl: { type: "ephemeral" as const } } };

/**
 * Anthropic caches only where the request says so. Mark the end of the tools,
 * the system prompt and the latest message (OpenCode's default "auto" policy,
 * three of Anthropic's four breakpoints), so each turn re-reads only what is
 * new. The system prompt moves into the messages because a plain `system`
 * string cannot carry provider options.
 */
export function withAnthropicCacheHints(
  system: string,
  messages: ModelMessage[],
  tools: ToolSet,
): { messages: ModelMessage[]; tools: ToolSet } {
  const marked: ModelMessage[] = [{ role: "system", content: system, providerOptions: EPHEMERAL }, ...messages];
  const last = marked.length - 1;
  if (last > 0) marked[last] = { ...marked[last], providerOptions: EPHEMERAL } as ModelMessage;

  const names = Object.keys(tools);
  const lastTool = names.at(-1);
  const nextTools: ToolSet = lastTool
    ? { ...tools, [lastTool]: { ...tools[lastTool], providerOptions: EPHEMERAL } }
    : tools;
  return { messages: marked, tools: nextTools };
}

export interface PromptCacheRead {
  inputTokens: number;
  cachedTokens: number;
}

/**
 * How much of a request's input the provider served from its cache, from the
 * AI SDK usage of one step. Shown next to the context meter so a change that
 * breaks caching is visible at once.
 */
export function promptCacheRead(usage: unknown): PromptCacheRead | null {
  if (!usage || typeof usage !== "object") return null;
  const u = usage as {
    inputTokens?: unknown;
    cachedInputTokens?: unknown;
    inputTokenDetails?: { cacheReadTokens?: unknown };
  };
  if (typeof u.inputTokens !== "number" || u.inputTokens <= 0) return null;
  const detail = u.inputTokenDetails?.cacheReadTokens;
  const cached = typeof detail === "number" ? detail : u.cachedInputTokens;
  // No cache field at all: the provider does not report it, which is not 0%.
  if (typeof cached !== "number") return null;
  return { inputTokens: u.inputTokens, cachedTokens: cached };
}

/** How many tool steps may pass without a todo_write before the model is reminded. */
export const TODO_REMINDER_STEPS = 3;

interface TodoLike {
  content: string;
  status: "pending" | "in_progress" | "completed";
}

/**
 * A nudge to keep the task list current. Models wrote the list once and never
 * touched it again, so the panel sat at "0/7" while the work was done. Empty
 * when the list is finished or was just updated.
 */
export function todoReminder(todos: readonly TodoLike[], stepsSinceUpdate: number): string {
  // Every TODO_REMINDER_STEPS steps without an update, not every step after it.
  if (todos.length === 0 || stepsSinceUpdate === 0 || stepsSinceUpdate % TODO_REMINDER_STEPS !== 0) return "";
  const done = todos.filter((t) => t.status === "completed").length;
  if (done === todos.length) return "";
  const current = todos.find((t) => t.status === "in_progress");
  const next = todos.find((t) => t.status === "pending");
  const where = current
    ? `In progress: "${current.content}".`
    : `Nothing is marked in_progress; next pending: "${next?.content ?? ""}".`;
  return [
    `<reminder>Task list: ${done}/${todos.length} done. ${where}`,
    "If a step has finished or started since your last update, call todo_write with the full list in this response, alongside your next tool call. Do not mention this reminder.</reminder>",
  ].join(" ");
}

/**
 * The reminder prepended to the first request of a prompt when the project's
 * task list still has unfinished items from an interrupted run. Request-only:
 * it is merged into the latest user message by withTurnContext and never
 * stored, so the transcript and the provider prefix cache stay intact.
 */
export function resumeTodoReminder(todos: readonly TodoLike[]): string {
  const remaining = todos.filter((todo) => todo.status !== "completed");
  if (remaining.length === 0) return "";
  const lines = remaining.map((todo) => {
    const mark = todo.status === "in_progress" ? "in progress" : "pending";
    return `- [${mark}] ${todo.content}`;
  });
  return [
    "<reminder>This chat has unfinished tasks from an interrupted run:",
    ...lines,
    "Continue from the first unfinished item instead of starting over. Keep todo_write current.</reminder>",
  ].join("\n");
}

/** Tool steps since the latest todo_write in this turn (all of them if there was none). */
export function stepsSinceTodoWrite(steps: readonly { toolCalls?: readonly { toolName: string }[] }[]): number {
  for (let i = steps.length - 1; i >= 0; i--) {
    if (steps[i]?.toolCalls?.some((call) => call.toolName === "todo_write")) return steps.length - 1 - i;
  }
  return steps.length;
}
