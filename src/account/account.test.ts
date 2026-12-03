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
  const client = await import("./client");
  const login = await import("./login");
  const voice = await import("./voice");
  return { store, client, login, voice };
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const SESSION = { access_token: "a1", refresh_token: "r1", expires_at: null, user: { email: "me@example.com" } };

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-account-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CORTEX_SERVER_URL", "https://server.test");
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("os");
  vi.resetModules();
  fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
});

describe("auth-store (shared with Cortex Desktop)", () => {
  it("reads and writes Desktop's ~/.cortex/auth.json, private to the user", async () => {
    const { store } = await load();
    expect(store.loadSession()).toBeNull();
    store.saveSession(SESSION);
    const file = path.join(home, ".cortex", "auth.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(SESSION);
    // Windows has no POSIX mode bits, and fs reports a synthetic value there, so
    // the "private to the user" half of this test only means anything on POSIX.
    if (process.platform !== "win32") {
      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    }
    expect(store.loadSession()).toEqual(SESSION);
    store.clearSession();
    expect(store.loadSession()).toBeNull();
  });

  it("reuses Desktop's device id and creates one when there is none", async () => {
    const { store } = await load();
    const id = store.getDeviceId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(store.getDeviceId()).toBe(id);
    fs.writeFileSync(path.join(home, ".cortex", "device_id"), "desktopdevice123456");
    expect(store.getDeviceId()).toBe("desktopdevice123456");
  });

  it("ignores a broken file", async () => {
    const { store } = await load();
    fs.mkdirSync(path.join(home, ".cortex"), { recursive: true });
    fs.writeFileSync(path.join(home, ".cortex", "auth.json"), "{not json");
    expect(store.loadSession()).toBeNull();
  });
});

describe("client", () => {
  it("sends the access token and refreshes it once on 401", async () => {
    const { store, client } = await load();
    store.saveSession(SESSION);
    const calls: Array<{ url: string; auth?: string }> = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        const auth = (init.headers as Record<string, string>).Authorization;
        calls.push({ url, auth });
        if (url.endsWith("/auth/refresh/")) return json(200, { access_token: "a2", expires_at: "2027-01-01" });
        return auth === "Bearer a2" ? json(200, { email: "me@example.com", plan: "pro" }) : json(401, {});
      }),
    );
    const me = await client.getMe();
    expect(me.plan).toBe("pro");
    expect(calls.map((c) => c.url.replace("https://server.test", ""))).toEqual([
      "/api/v1/auth/me/",
      "/api/v1/auth/refresh/",
      "/api/v1/auth/me/",
    ]);
    expect(store.loadSession()?.access_token).toBe("a2");
    expect(store.loadSession()?.refresh_token).toBe("r1");
  });

  it("explains a sign-out from the server and clears the session", async () => {
    const { store, client } = await load();
    store.saveSession(SESSION);
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/auth/refresh/")
          ? json(401, {
              error: "session_revoked",
              detail: "This device was signed out from your account's Security page.",
            })
          : json(401, {}),
      ),
    );
    await expect(client.getMe()).rejects.toThrow(/Security page/);
    expect(store.loadSession()).toBeNull();
  });

  it("says how to sign in when there is no session", async () => {
    const { client } = await load();
    await expect(client.getMe()).rejects.toThrow(/cortex login/);
  });
});

describe("login", () => {
  it("accepts the browser's callback only with the right state", async () => {
    const { login } = await load();
    const port = 19000 + Math.floor(Math.random() * 500);
    const ok = login.waitForCallback("s1", { port, timeoutMs: 5000 });
    await ok.ready;
    const res = await fetch(`http://127.0.0.1:${port}/callback?code=c1&state=s1`);
    expect(res.status).toBe(200);
    expect(await ok.code).toBe("c1");

    const bad = login.waitForCallback("s2", { port: port + 1, timeoutMs: 5000 });
    await bad.ready;
    const rejected = expect(bad.code).rejects.toThrow(/different request/);
    expect((await fetch(`http://127.0.0.1:${port + 1}/callback?code=c2&state=nope`)).status).toBe(400);
    await rejected;
  });

  it("keeps a working session instead of signing in again", async () => {
    const { store, login } = await load();
    store.saveSession(SESSION);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { email: "me@example.com" })),
    );
    const result = await login.loginWithPassword("me@example.com", "pw");
    expect(result.status).toBe("already-signed-in");
  });

  it("signs in with email and password and saves the session", async () => {
    const { store, login } = await load();
    const bodies: unknown[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init: RequestInit) => {
        bodies.push(JSON.parse(String(init.body)));
        return json(200, {
          access_token: "a9",
          refresh_token: "r9",
          expires_at: "x",
          user: { email: "me@example.com" },
        });
      }),
    );
    const result = await login.loginWithPassword("me@example.com", "pw");
    expect(result.status).toBe("signed-in");
    expect(store.loadSession()?.access_token).toBe("a9");
    expect((bodies[0] as { device_info: { app: string; device_id: string } }).device_info).toMatchObject({
      app: "cortex_cli",
      device_id: expect.stringMatching(/^[0-9a-f]{32}$/),
    });
  });
});

describe("voice", () => {
  it("follows the account's voice languages unless one is configured", async () => {
    const { voice } = await load();
    const user = (codes: string[]) => ({ voice_languages: codes.map((code) => ({ code })) });
    expect(voice.chooseVoiceLanguage("ml", user(["en"]))).toBe("ml");
    expect(voice.chooseVoiceLanguage(undefined, user(["ml"]))).toBe("ml");
    expect(voice.chooseVoiceLanguage(undefined, user(["en", "ml"]))).toBe("auto");
    expect(voice.chooseVoiceLanguage(undefined, user([]))).toBe("en");
  });

  it("sends the audio to the server's speech_to_text service", async () => {
    const { store, voice } = await load();
    store.saveSession(SESSION);
    let posted: Record<string, unknown> = {};
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        if (url.endsWith("/billing/subscription/")) return json(200, { license_key: "lic_1" });
        posted = JSON.parse(String(init.body));
        return json(200, { status: "success", data: { text: " നമസ്കാരം " } });
      }),
    );
    const result = await voice.transcribeWithCortex({
      audio: new Uint8Array([1, 2, 3]),
      mimeType: "audio/ogg",
      language: "ml",
    });
    expect(result).toEqual({ text: "നമസ്കാരം", language: "ml" });
    expect(posted).toMatchObject({
      license_key: "lic_1",
      service: "speech_to_text",
      mimetype: "audio/ogg",
      language: "ml",
    });
    expect(posted.audio_b64).toBe(Buffer.from([1, 2, 3]).toString("base64"));
  });

  it("names what is missing: an account, or a plan", async () => {
    const { store, voice } = await load();
    await expect(voice.transcribeWithCortex({ audio: new Uint8Array([1]), language: "en" })).rejects.toThrow(
      /cortex login/,
    );
    store.saveSession(SESSION);
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => json(200, { license_key: "" })),
    );
    await expect(voice.transcribeWithCortex({ audio: new Uint8Array([1]), language: "en" })).rejects.toThrow(
      /active Cortex plan/,
    );
  });
});
