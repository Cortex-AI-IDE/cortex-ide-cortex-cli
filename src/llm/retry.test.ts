import { APICallError } from "ai";
import { describe, expect, it } from "vitest";
import {
  canReplayOverflow,
  canRetryTurn,
  delay,
  isContextLimitError,
  isTransientApiError,
  retryDelayMs,
  retryNotice,
  STREAM_MAX_RETRIES,
  TURN_RETRY_LIMIT,
} from "./retry";

function apiError(statusCode: number, message = "request failed", isRetryable = false): APICallError {
  return new APICallError({
    message,
    url: "https://example.test/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    isRetryable,
  });
}

describe("isTransientApiError", () => {
  it("treats throttling and 5xx responses as transient", () => {
    for (const status of [408, 429, 500, 502, 503, 504, 529]) {
      expect(isTransientApiError(apiError(status))).toBe(true);
    }
  });

  it("trusts the SDK's own retryable flag", () => {
    expect(isTransientApiError(apiError(418, "teapot", true))).toBe(true);
  });

  it("does not re-decide a status code by matching the error body", () => {
    // Providers put words like "rate limit" inside permanent 400 bodies.
    expect(isTransientApiError(apiError(400, "rate limit configuration error"))).toBe(false);
    expect(isTransientApiError(apiError(422, "upstream error in your request"))).toBe(false);
  });

  it("never retries auth, validation or context-window failures", () => {
    expect(isTransientApiError(apiError(400))).toBe(false);
    expect(isTransientApiError(apiError(401))).toBe(false);
    expect(isTransientApiError(apiError(403))).toBe(false);
    expect(isTransientApiError(apiError(404))).toBe(false);
    expect(isTransientApiError(apiError(422))).toBe(false);
    expect(isTransientApiError(new Error("model does not exist"))).toBe(false);
    expect(isTransientApiError(null)).toBe(false);
    expect(isTransientApiError(undefined)).toBe(false);
  });

  it("catches connection drops that only surface as a message", () => {
    expect(isTransientApiError(new TypeError("fetch failed"))).toBe(true);
    expect(isTransientApiError(new Error("socket hang up"))).toBe(true);
    expect(isTransientApiError(Object.assign(new Error("read failed"), { code: "ECONNRESET" }))).toBe(true);
    expect(isTransientApiError(new Error("The service is temporarily overloaded"))).toBe(true);
  });
});

describe("retryDelayMs", () => {
  it("backs off exponentially and caps out", () => {
    expect(retryDelayMs(0)).toBe(1_000);
    expect(retryDelayMs(1)).toBe(2_000);
    expect(retryDelayMs(2)).toBe(4_000);
    expect(retryDelayMs(3)).toBe(8_000);
    expect(retryDelayMs(9)).toBe(8_000);
  });

  it("honours a retry-after header from the provider", () => {
    const error = new APICallError({
      message: "slow down",
      url: "https://example.test/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 429,
      isRetryable: true,
      responseHeaders: { "retry-after": "3" },
    });
    expect(retryDelayMs(0, error)).toBe(3_000);
    // A wait longer than our budget is clamped, and that error is not retried at
    // all, so the clamp only ever caps the delay we would have shown.
    const longWait = new APICallError({
      message: "slow down",
      url: "https://example.test/v1/chat/completions",
      requestBodyValues: {},
      statusCode: 429,
      responseHeaders: { "retry-after": "600" },
    });
    expect(retryDelayMs(0, longWait)).toBe(60_000);
    expect(isTransientApiError(longWait)).toBe(false);
  });

  it("falls back to the local schedule when there is no header", () => {
    expect(retryDelayMs(1, apiError(503))).toBe(2_000);
    expect(retryDelayMs(1, new Error("fetch failed"))).toBe(2_000);
  });
});

describe("retryNotice", () => {
  it("tells the user what happened and when it retries", () => {
    expect(retryNotice(1, 2_000)).toBe(`Provider request failed. Retrying in 2s (1/${TURN_RETRY_LIMIT})…\n\n`);
    expect(retryNotice(2, 4_000, 2)).toContain("(2/2)");
  });

  it("never renders a sub-second wait as 0s", () => {
    expect(retryNotice(1, 400)).toContain("Retrying in 1s");
  });
});

describe("delay", () => {
  it("resolves after the wait", async () => {
    await expect(delay(5)).resolves.toBeUndefined();
  });

  it("rejects immediately when the signal is already aborted", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(delay(50, controller.signal)).rejects.toThrow("aborted");
  });

  it("rejects when the signal aborts mid-wait, so a cancel is not delayed by the backoff", async () => {
    const controller = new AbortController();
    const pending = delay(5_000, controller.signal);
    controller.abort();
    await expect(pending).rejects.toThrow("aborted");
  });
});

describe("retry policy", () => {
  it("keeps the SDK and turn budgets small enough to stay responsive", () => {
    expect(STREAM_MAX_RETRIES).toBeGreaterThan(0);
    expect(TURN_RETRY_LIMIT).toBeGreaterThan(0);
    expect(TURN_RETRY_LIMIT).toBeLessThanOrEqual(3);
  });
});

describe("canRetryTurn", () => {
  const clean = { aborted: false, finishedSteps: 0, toolCalls: 0, assistantText: "", attempts: 0 };

  it("retries a transient failure when nothing has been shown or run", () => {
    expect(canRetryTurn(clean, apiError(503))).toBe(true);
  });

  it("refuses once a step finished, because that step may have written files or run shell", () => {
    expect(canRetryTurn({ ...clean, finishedSteps: 1 }, apiError(503))).toBe(false);
  });

  it("refuses once a tool call started, because the tool may have run before the step finished", () => {
    expect(canRetryTurn({ ...clean, toolCalls: 1 }, apiError(503))).toBe(false);
  });

  it("refuses once text reached the user, so output is never duplicated", () => {
    expect(canRetryTurn({ ...clean, assistantText: "partial answer" }, apiError(503))).toBe(false);
    expect(canRetryTurn({ ...clean, assistantText: "   \n " }, apiError(503))).toBe(true);
  });

  it("refuses when the user cancelled", () => {
    expect(canRetryTurn({ ...clean, aborted: true }, apiError(503))).toBe(false);
  });

  it("refuses once the retry budget is spent", () => {
    expect(canRetryTurn({ ...clean, attempts: TURN_RETRY_LIMIT }, apiError(503))).toBe(false);
  });

  it("refuses failures that would fail again: auth, validation, missing model", () => {
    expect(canRetryTurn(clean, apiError(401))).toBe(false);
    expect(canRetryTurn(clean, new Error("model not found"))).toBe(false);
  });
});

describe("isContextLimitError", () => {
  it("recognizes provider overflow phrasings", () => {
    expect(isContextLimitError(new Error("prompt is too long: maximum context length exceeded"))).toBe(true);
    expect(isContextLimitError(new Error("too many tokens in the request"))).toBe(true);
    expect(isContextLimitError(new Error("context window overflow"))).toBe(true);
  });

  it("leaves other failures alone", () => {
    expect(isContextLimitError(new Error("401 unauthorized"))).toBe(false);
    expect(isContextLimitError(new Error("rate limit exceeded"))).toBe(false);
  });
});

/**
 * Overflow recovery replays the whole turn after compacting. The replay is
 * only safe under the same invariant as canRetryTurn: nothing shown, no tool
 * run. A step that already executed tools must never be replayed, or the
 * model re-issues the same writes and shell commands.
 */
describe("canReplayOverflow", () => {
  const clean = { attempted: false, finishedSteps: 0, toolCalls: 0, assistantText: "", hasModelInfo: true };
  const overflow = new Error("prompt is too long: maximum context length exceeded");

  it("replays a context overflow when nothing has been shown or run", () => {
    expect(canReplayOverflow(clean, overflow)).toBe(true);
  });

  it("refuses once a step finished — its tools already ran and would run again", () => {
    expect(canReplayOverflow({ ...clean, finishedSteps: 1 }, overflow)).toBe(false);
  });

  it("refuses while a tool call is active, even before its step finishes", () => {
    expect(canReplayOverflow({ ...clean, toolCalls: 1 }, overflow)).toBe(false);
  });

  it("refuses once text reached the user, so output is never duplicated", () => {
    expect(canReplayOverflow({ ...clean, assistantText: "partial answer" }, overflow)).toBe(false);
    expect(canReplayOverflow({ ...clean, assistantText: "   \n " }, overflow)).toBe(true);
  });

  it("refuses a second recovery attempt", () => {
    expect(canReplayOverflow({ ...clean, attempted: true }, overflow)).toBe(false);
  });

  it("refuses without model info to compact against", () => {
    expect(canReplayOverflow({ ...clean, hasModelInfo: false }, overflow)).toBe(false);
  });

  it("refuses failures that are not context overflows", () => {
    expect(canReplayOverflow(clean, apiError(503))).toBe(false);
    expect(canReplayOverflow(clean, new Error("401 unauthorized"))).toBe(false);
  });
});
