import { describe, expect, it, vi } from "vitest";
import { SlackApi } from "./api";

interface Call {
  url: string;
  init: RequestInit;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function recorder(responses: Array<Response | Error>): { calls: Call[]; fetchImpl: typeof fetch } {
  const calls: Call[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error("no response queued");
    if (next instanceof Error) throw next;
    return next;
  }) as typeof fetch;
  return { calls, fetchImpl };
}

describe("SlackApi", () => {
  it("posts form-encoded with the bot token and returns the message ts", async () => {
    const { calls, fetchImpl } = recorder([jsonResponse({ ok: true, ts: "1700000000.000100" })]);
    const api = new SlackApi({ botToken: "xoxb-test", appToken: "xapp-test", fetchImpl });

    await expect(api.postMessage("D123", "hello")).resolves.toBe("1700000000.000100");
    expect(calls[0]!.url).toBe("https://slack.com/api/chat.postMessage");
    expect(calls[0]!.init.method).toBe("POST");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer xoxb-test");
    expect(calls[0]!.init.body).toContain("channel=D123");
    expect(calls[0]!.init.body).toContain("unfurl_links=false");
  });

  it("opens Socket Mode with the app token, not the bot token", async () => {
    const { calls, fetchImpl } = recorder([jsonResponse({ ok: true, url: "wss://wss-primary.slack.com/link" })]);
    const api = new SlackApi({ botToken: "xoxb-test", appToken: "xapp-test", fetchImpl });

    await expect(api.openSocketUrl()).resolves.toBe("wss://wss-primary.slack.com/link");
    expect(calls[0]!.url).toBe("https://slack.com/api/apps.connections.open");
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer xapp-test");
  });

  it("retries a rate-limited call after retry_after", async () => {
    const sleep = vi.fn(async () => {});
    const { calls, fetchImpl } = recorder([
      jsonResponse({ ok: false, error: "ratelimited", retry_after: 2 }, 429),
      jsonResponse({ ok: true, ts: "1.2" }),
    ]);
    const api = new SlackApi({ botToken: "xoxb-test", fetchImpl, sleep });

    await expect(api.postMessage("D1", "hi")).resolves.toBe("1.2");
    expect(sleep).toHaveBeenCalledWith(2000);
    expect(calls).toHaveLength(2);
  });

  it("does not retry a logical error and reports it", async () => {
    // One response per call: Slack answers logical errors with HTTP 200.
    const { calls, fetchImpl } = recorder([
      jsonResponse({ ok: false, error: "channel_not_found" }),
      jsonResponse({ ok: false, error: "invalid_auth" }),
    ]);
    const api = new SlackApi({ botToken: "xoxb-test", fetchImpl });

    await expect(api.postMessage("D1", "hi")).resolves.toBeNull();
    await expect(api.authTest()).resolves.toMatchObject({ ok: false, error: "invalid_auth" });
    expect(calls).toHaveLength(2);
  });

  it("maps auth.test into a status the bridge can show", async () => {
    const { fetchImpl } = recorder([
      jsonResponse({ ok: true, user: "cortex", team: "Acme", user_id: "U0BOT", bot_id: "B1" }),
    ]);
    const api = new SlackApi({ botToken: "xoxb-test", fetchImpl });
    await expect(api.authTest()).resolves.toEqual({
      ok: true,
      userName: "cortex",
      team: "Acme",
      userId: "U0BOT",
      botId: "B1",
      error: undefined,
    });
  });

  it("downloads a private file only from files.slack.com, with the bot token", async () => {
    const { calls, fetchImpl } = recorder([
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "Content-Length": "3" },
      }),
      new Response(new Uint8Array([1]), { status: 200 }),
    ]);
    const api = new SlackApi({ botToken: "xoxb-test", fetchImpl });

    await expect(api.downloadFile("https://files.slack.com/files-pri/T1-F1/x.m4a", 10)).resolves.toEqual(
      new Uint8Array([1, 2, 3]),
    );
    expect((calls[0]!.init.headers as Record<string, string>).Authorization).toBe("Bearer xoxb-test");
    // A host that is not Slack is refused without a request.
    await expect(api.downloadFile("https://evil.test/x.m4a", 10)).resolves.toBeNull();
    expect(calls).toHaveLength(1);
  });

  it("refuses a download over the size cap", async () => {
    const { fetchImpl } = recorder([
      new Response(new Uint8Array([1, 2, 3]), {
        status: 200,
        headers: { "Content-Length": "3" },
      }),
    ]);
    const api = new SlackApi({ botToken: "xoxb-test", fetchImpl });
    await expect(api.downloadFile("https://files.slack.com/x.m4a", 2)).resolves.toBeNull();
  });

  it("treats already_reacted as success", async () => {
    const { fetchImpl } = recorder([jsonResponse({ ok: false, error: "already_reacted" })]);
    const api = new SlackApi({ botToken: "xoxb-test", fetchImpl });
    await expect(api.addReaction("D1", "1.2", "eyes")).resolves.toBe(true);
  });
});
