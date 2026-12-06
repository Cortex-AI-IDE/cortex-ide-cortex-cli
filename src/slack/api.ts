import { SLACK_API } from "./config";

/**
 * The Slack Web API, over plain HTTPS.
 *
 * Everything is form-encoded and authenticated with `Authorization: Bearer`.
 * Slack answers HTTP 200 with `{ok:false, error}` for logical errors, so the
 * caller must read `ok`; only transport failures and 429s are retried here.
 * Tokens are never included in an error message.
 */

export interface SlackResponse {
  ok?: boolean;
  error?: string;
  [key: string]: unknown;
}

export interface SlackAuthInfo {
  ok: boolean;
  userName?: string;
  team?: string;
  userId?: string;
  botId?: string;
  error?: string;
}

export interface SlackApiOptions {
  botToken: string;
  appToken?: string;
  fetchImpl?: typeof fetch;
  /** Injectable for tests; defaults to a real sleep. */
  sleep?: (ms: number) => Promise<void>;
  maxAttempts?: number;
  /** Per-request timeout in ms. */
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;
const MAX_RETRY_AFTER_S = 60;

function encode(params: Record<string, unknown>): string {
  const body = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    if (Array.isArray(value) || typeof value === "object") {
      body.set(key, JSON.stringify(value));
    } else {
      body.set(key, String(value));
    }
  }
  return body.toString();
}

export class SlackApi {
  private readonly botToken: string;
  private readonly appToken?: string;
  private readonly fetchImpl: typeof fetch;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxAttempts: number;
  private readonly timeoutMs: number;

  constructor(options: SlackApiOptions) {
    this.botToken = options.botToken;
    this.appToken = options.appToken;
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.sleep = options.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
    this.maxAttempts = Math.max(1, options.maxAttempts ?? 3);
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  /** POST one method and return Slack's JSON. Never throws for an API error. */
  private async call(method: string, params: Record<string, unknown> = {}, appToken = false): Promise<SlackResponse> {
    const token = appToken ? this.appToken : this.botToken;
    if (!token) return { ok: false, error: appToken ? "app_token_missing" : "bot_token_missing" };

    let lastError: SlackResponse = { ok: false, error: "request_failed" };

    for (let attempt = 1; attempt <= this.maxAttempts; attempt++) {
      try {
        const response = await this.fetchImpl(`${SLACK_API}${method}`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/x-www-form-urlencoded",
          },
          body: encode(params),
          signal: AbortSignal.timeout(this.timeoutMs),
        });

        const data = (await response.json().catch(() => null)) as SlackResponse | null;
        const payload = data ?? { ok: false, error: `invalid_response_${response.status}` };

        if (response.status === 429 || payload.error === "ratelimited") {
          const retryAfter = Number((payload as { retry_after?: number }).retry_after);
          const waitSeconds = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter : 1;
          lastError = { ok: false, error: "ratelimited" };
          if (attempt === this.maxAttempts || waitSeconds > MAX_RETRY_AFTER_S) return lastError;
          await this.sleep(waitSeconds * 1000);
          continue;
        }

        return payload;
      } catch (error) {
        // Transport failure: retry with a small backoff. The token is not in
        // the message, and only the error type is kept.
        lastError = { ok: false, error: error instanceof Error ? error.name : "transport_error" };
        if (attempt === this.maxAttempts) return lastError;
        await this.sleep(Math.min(2 ** (attempt - 1), 4) * 1000);
      }
    }

    return lastError;
  }

  /** Identify the bot and the workspace (used by the bridge status line). */
  async authTest(): Promise<SlackAuthInfo> {
    const response = await this.call("auth.test");
    return {
      ok: response.ok === true,
      userName: typeof response.user === "string" ? response.user : undefined,
      team: typeof response.team === "string" ? response.team : undefined,
      userId: typeof response.user_id === "string" ? response.user_id : undefined,
      botId: typeof response.bot_id === "string" ? response.bot_id : undefined,
      error: typeof response.error === "string" ? response.error : undefined,
    };
  }

  /** A short-lived `wss://` URL for Socket Mode. */
  async openSocketUrl(): Promise<string | null> {
    const response = await this.call("apps.connections.open", {}, true);
    return response.ok === true && typeof response.url === "string" ? response.url : null;
  }

  /** Post a message and return its `ts` (Slack's message id), or null. */
  async postMessage(channel: string, text: string, options: { threadTs?: string } = {}): Promise<string | null> {
    const response = await this.call("chat.postMessage", {
      channel,
      text,
      unfurl_links: false,
      unfurl_media: false,
      ...(options.threadTs ? { thread_ts: options.threadTs } : {}),
    });
    return response.ok === true && typeof response.ts === "string" ? response.ts : null;
  }

  /** Edit a message. Sending text without blocks also drops its buttons. */
  async updateMessage(channel: string, ts: string, text: string): Promise<boolean> {
    const response = await this.call("chat.update", { channel, ts, text });
    return response.ok === true;
  }

  /**
   * Download a private file (audio or image) from Slack.
   *
   * Only `https://files.slack.com` is accepted: the bot token goes in the
   * Authorization header, so a redirect or a host swap must never carry it
   * somewhere else. The size cap is enforced while reading.
   */
  async downloadFile(url: string, maxBytes: number): Promise<Uint8Array | null> {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      return null;
    }
    if (parsed.protocol !== "https:" || parsed.hostname !== "files.slack.com") return null;

    try {
      const response = await this.fetchImpl(url, {
        headers: { Authorization: `Bearer ${this.botToken}` },
        redirect: "error",
        signal: AbortSignal.timeout(Math.max(this.timeoutMs, 30_000)),
      });
      if (!response.ok) return null;
      const declared = Number(response.headers.get("content-length") ?? 0);
      if (Number.isFinite(declared) && declared > maxBytes) return null;
      const bytes = new Uint8Array(await response.arrayBuffer());
      return bytes.byteLength > maxBytes ? null : bytes;
    } catch {
      return null;
    }
  }

  /** Add a reaction; `already_reacted` counts as success. */
  async addReaction(channel: string, ts: string, name: string): Promise<boolean> {
    const response = await this.call("reactions.add", { channel, timestamp: ts, name });
    return response.ok === true || response.error === "already_reacted";
  }

  /**
   * Upload a file through Slack's external-upload flow:
   * getUploadURLExternal -> POST the bytes -> completeUploadExternal.
   *
   * No retry here: a person is waiting for this attachment.
   */
  async uploadFile(
    channel: string,
    bytes: Uint8Array,
    filename: string,
    options: { title?: string; comment?: string } = {},
  ): Promise<boolean> {
    const safeName = filename.replace(/[^A-Za-z0-9._-]/g, "_") || "file";
    const opened = await this.call("files.getUploadURLExternal", {
      filename: safeName,
      length: bytes.byteLength,
    });
    if (opened.ok !== true || typeof opened.upload_url !== "string" || typeof opened.file_id !== "string") {
      return false;
    }

    try {
      const form = new FormData();
      form.append("file", new Blob([bytes]), safeName);
      const uploaded = await this.fetchImpl(opened.upload_url, {
        method: "POST",
        body: form,
        signal: AbortSignal.timeout(Math.max(this.timeoutMs, 30_000)),
      });
      if (!uploaded.ok) return false;
    } catch {
      return false;
    }

    const completed = await this.call("files.completeUploadExternal", {
      files: [{ id: opened.file_id, title: options.title ?? safeName }],
      channel_id: channel,
      ...(options.comment ? { initial_comment: options.comment } : {}),
    });
    return completed.ok === true;
  }
}
