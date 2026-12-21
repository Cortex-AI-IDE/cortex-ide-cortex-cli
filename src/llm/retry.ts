import { APICallError } from "ai";

/**
 * Retries handed to the AI SDK for a single HTTP request. The SDK retries the
 * request itself (before any step output exists), which is safe: nothing the
 * user has seen is replayed and no tool has run twice.
 */
export const STREAM_MAX_RETRIES = 2;

/**
 * Whole-turn retries performed by the agent when a stream dies before it has
 * emitted any text and before any step finished. Anything later than that is
 * deliberately not retried, so emitted output and tool side effects are never
 * duplicated.
 */
export const TURN_RETRY_LIMIT = 2;

const RETRYABLE_STATUS = new Set([408, 409, 425, 429, 500, 502, 503, 504, 529]);

const RETRYABLE_MESSAGE =
  /overloaded|rate.?limit|too many requests|temporarily (unavailable|overloaded)|timed? ?out|econnreset|econnrefused|econnaborted|etimedout|enotfound|eai_again|socket hang up|fetch failed|network error|bad gateway|service unavailable|internal server error|upstream (error|connect)/i;

const BASE_DELAY_MS = 1_000;
const MAX_DELAY_MS = 8_000;
/**
 * Longest we are willing to sit in backoff. A provider asking us to wait longer
 * than this is better surfaced to the user than silently retried too early.
 */
const MAX_RETRY_AFTER_MS = 60_000;

function statusCodeOf(error: unknown): number | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { statusCode?: unknown; status?: unknown; code?: unknown };
  for (const value of [candidate.statusCode, candidate.status, candidate.code]) {
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return undefined;
}

function messageOf(error: unknown): string {
  if (typeof error === "string") return error;
  if (!(error instanceof Error)) return "";
  // Node's socket errors carry the useful part in `code` ("ECONNRESET") while
  // the message stays generic ("read failed"), so match on both.
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? `${error.message} ${code}` : error.message;
}

/**
 * True when the failure is worth retrying: throttling, a 5xx, or a dropped
 * connection. Authentication, validation and context-window errors are not.
 */
export function isTransientApiError(error: unknown): boolean {
  if (!error) return false;

  // Asking us to wait longer than our budget is a "come back later", not a
  // transient blip: retrying early would just be throttled again.
  const requested = rawRetryAfterMs(error);
  if (requested !== undefined && requested > MAX_RETRY_AFTER_MS) return false;

  if (APICallError.isInstance(error)) {
    // With a status code the response is definitive. Do not fall back to
    // matching the body text: provider error bodies say things like "upstream
    // error" inside a permanent 400.
    if (error.statusCode) return RETRYABLE_STATUS.has(error.statusCode) || error.isRetryable;
    return error.isRetryable;
  }

  const status = statusCodeOf(error);
  if (status !== undefined && RETRYABLE_STATUS.has(status)) return true;
  // `fetch` reports connection failures only as a message ("fetch failed",
  // "socket hang up"), so the text check carries most of the weight here.
  return RETRYABLE_MESSAGE.test(messageOf(error));
}

/** The provider's exact request, before we decide whether it is acceptable. */
function rawRetryAfterMs(error: unknown): number | undefined {
  if (!APICallError.isInstance(error)) return undefined;
  const headers = error.responseHeaders;
  if (!headers) return undefined;
  const raw = Object.entries(headers).find(([key]) => key.toLowerCase() === "retry-after")?.[1];
  if (!raw) return undefined;

  const seconds = Number(raw);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1_000;

  const dateMs = Date.parse(raw);
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now();
    return delta > 0 ? delta : 0;
  }
  return undefined;
}

/**
 * Backoff for the given zero-based attempt: 1s, 2s, 4s, capped at 8s. A
 * `retry-after` header from the provider wins over the local schedule.
 */
export function retryDelayMs(attempt: number, error?: unknown): number {
  const fromHeader = error === undefined ? undefined : rawRetryAfterMs(error);
  if (fromHeader !== undefined) return Math.min(fromHeader, MAX_RETRY_AFTER_MS);
  const exponent = Math.max(0, Math.min(attempt, 8));
  return Math.min(BASE_DELAY_MS * 2 ** exponent, MAX_DELAY_MS);
}

/** What the agent knows about the attempt that just failed. */
export interface TurnRetryState {
  /** The user cancelled; a retry would fight the cancel. */
  aborted: boolean;
  /** Steps that already completed in this turn (each may have run a tool). */
  finishedSteps: number;
  /**
   * Tool calls seen in this attempt. A tool runs and streams its result before
   * the step finishes, so `finishedSteps` alone is not enough to know the turn
   * is side-effect free.
   */
  toolCalls: number;
  /** Text already streamed to the user. */
  assistantText: string;
  /** Whole-turn retries spent so far. */
  attempts: number;
}

/**
 * The single gate for replaying a turn. A retry is only safe while nothing has
 * reached the user and no tool has run, so a retry can never duplicate output
 * or a file write / shell command.
 */
export function canRetryTurn(state: TurnRetryState, error: unknown): boolean {
  return (
    !state.aborted &&
    state.finishedSteps === 0 &&
    state.toolCalls === 0 &&
    state.assistantText.trim() === "" &&
    state.attempts < TURN_RETRY_LIMIT &&
    isTransientApiError(error)
  );
}

/** Provider-side context/token overflow — the one 400-class failure worth compacting for. */
export function isContextLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(context|token|prompt).*(limit|length|large|window|overflow)|too many tokens|maximum context/i.test(message);
}

export interface OverflowReplayState {
  /** A recovery replay was already attempted this turn. */
  attempted: boolean;
  finishedSteps: number;
  toolCalls: number;
  assistantText: string;
  hasModelInfo: boolean;
}

/**
 * The single gate for overflow recovery, which replays the whole turn after
 * compacting. Same invariant as canRetryTurn: nothing shown, no tool run —
 * otherwise the replay re-issues side-effecting tools that already executed.
 */
export function canReplayOverflow(state: OverflowReplayState, error: unknown): boolean {
  return (
    !state.attempted &&
    state.finishedSteps === 0 &&
    state.toolCalls === 0 &&
    state.assistantText.trim() === "" &&
    state.hasModelInfo &&
    isContextLimitError(error)
  );
}

/** User-facing line shown in the transcript when a turn is retried. */
export function retryNotice(attempt: number, delayMs: number, limit = TURN_RETRY_LIMIT): string {
  const seconds = Math.max(1, Math.round(delayMs / 1_000));
  return `Provider request failed. Retrying in ${seconds}s (${attempt}/${limit})…\n\n`;
}

/** Abort-aware sleep used between retries. */
export function delay(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) return Promise.reject(new Error("Request aborted"));
  if (ms <= 0) return Promise.resolve();

  return new Promise<void>((resolve, reject) => {
    let timeout: ReturnType<typeof setTimeout> | undefined;

    function onAbort() {
      if (timeout !== undefined) clearTimeout(timeout);
      reject(new Error("Request aborted"));
    }

    timeout = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal?.addEventListener("abort", onAbort, { once: true });
    // The abort may have landed between the check above and addEventListener,
    // in which case the listener never fires.
    if (signal?.aborted) onAbort();
  });
}
