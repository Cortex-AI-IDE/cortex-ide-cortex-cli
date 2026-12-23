import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let home = "";

async function load() {
  vi.resetModules();
  vi.doMock("os", async () => {
    const actual = await vi.importActual<typeof import("os")>("os");
    return { ...actual, default: { ...actual, homedir: () => home }, homedir: () => home };
  });
  const store = await import("./auth-store");
  const sub = await import("./subscription");
  return { store, sub };
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const SESSION = { access_token: "a1", refresh_token: "r1", expires_at: null, user: { email: "me@example.com" } };

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-sub-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CORTEX_SERVER_URL", "https://server.test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("os");
  vi.resetModules();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("userHasSubscription", () => {
  it("follows Desktop: the flag or a paid plan name, never an expired plan", async () => {
    const { sub } = await load();
    expect(sub.userHasSubscription(null)).toBe(false);
    expect(sub.userHasSubscription({ plan: "free" })).toBe(false);
    expect(sub.userHasSubscription({ has_subscription: true })).toBe(true);
    expect(sub.userHasSubscription({ plan: " Pro_Yearly " })).toBe(true);
    expect(sub.userHasSubscription({ plan: "starter" })).toBe(true);
    expect(sub.userHasSubscription({ plan: "pro", subscription_expired: true })).toBe(false);
  });
});

describe("checkAccess", () => {
  it("is locked when signed out, without calling the server", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { sub } = await load();
    const access = await sub.checkAccess("Telegram");
    expect(access).toMatchObject({ ok: false, reason: "signed-out" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("is locked for a signed-in account without a plan", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { email: "me@example.com", plan: "free" })),
    );
    const { store, sub } = await load();
    store.saveSession(SESSION);
    const access = await sub.checkAccess("Web search");
    expect(access).toMatchObject({ ok: false, reason: "no-plan" });
    if (!access.ok) expect(access.message).toContain("Web search needs an active Cortex plan");
  });

  it("opens for a subscriber and caches the answer", async () => {
    const fetchMock = vi.fn(async () => json(200, { email: "me@example.com", has_subscription: true }));
    vi.stubGlobal("fetch", fetchMock);
    const { store, sub } = await load();
    store.saveSession(SESSION);
    expect(await sub.checkAccess("Telegram")).toEqual({ ok: true });
    expect(await sub.checkAccess("Telegram")).toEqual({ ok: true });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("goes by the saved plan when the server cannot be reached", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Promise.reject(new Error("offline"))),
    );
    const { store, sub } = await load();
    store.saveSession({ ...SESSION, user: { email: "me@example.com", plan: "pro" } });
    expect(await sub.checkAccess("Telegram")).toEqual({ ok: true });
  });
});
