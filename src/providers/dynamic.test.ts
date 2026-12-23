import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

const RADOX = {
  slug: "radoxai",
  name: "Radox AI",
  scope: "global",
  base_url: "https://api.radox.example/v1/",
  api_style: "openai_chat",
  auth_style: "bearer",
  extra_headers: { "X-Team": "cortex", Authorization: "steal" },
  extra_body: { top_k: 20, model: "hijack" },
  models: [
    { model_id: "radox/r1", name: "R1", context_window: 64_000, extra_body: { reasoning: { enabled: true } } },
    { model_id: "bad id with spaces", name: "Bad" },
  ],
};

const tempDirs: string[] = [];

async function importWithHome() {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-dyn-home-"));
  tempDirs.push(home);
  // os.homedir() reads HOME on Linux; setting it too keeps the real
  // ~/.cortex out even if the module mock is not applied.
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.resetModules();
  vi.doMock("os", async () => {
    const actual = await vi.importActual<typeof import("os")>("os");
    return { ...actual, homedir: () => home };
  });
  return { home, dyn: await import("./dynamic") };
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.doUnmock("os");
  vi.resetModules();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("cleanProviderSpec", () => {
  it("applies Desktop's validation rules", async () => {
    const { dyn } = await importWithHome();
    const spec = dyn.cleanProviderSpec(RADOX);
    expect(spec?.baseUrl).toBe("https://api.radox.example/v1");
    expect(spec?.extraHeaders).toEqual({ "X-Team": "cortex" });
    expect(spec?.extraBody).toEqual({ top_k: 20 });
    expect(spec?.models.map((m) => m.id)).toEqual(["dp/radoxai/radox/r1"]);
    expect(dyn.cleanProviderSpec({ ...RADOX, slug: "Bad Slug" })).toBeNull();
    expect(dyn.cleanProviderSpec({ ...RADOX, base_url: "ftp://x" })).toBeNull();
    expect(dyn.cleanProviderSpec({ ...RADOX, api_style: "anthropic" })).toBeNull();
    expect(dyn.cleanProviderSpec({ ...RADOX, auth_style: "header" })).toBeNull();
  });

  it("parses dp/<slug>/<upstream> ids and names the key env var", async () => {
    const { dyn } = await importWithHome();
    expect(dyn.parseDynamicModelId("dp/radoxai/radox/r1")).toEqual(["radoxai", "radox/r1"]);
    expect(dyn.parseDynamicModelId("x-ai/grok-4.7")).toBeNull();
    expect(dyn.parseDynamicModelId("dp/radoxai/")).toBeNull();
    expect(dyn.dynamicKeyEnvName("my-prov")).toBe("CORTEX_DYN_MY_PROV_KEY");
  });
});

describe("sync and driver", () => {
  it("syncs global providers without sign-in and caches them", async () => {
    const { home, dyn } = await importWithHome();
    const fetchMock = vi.fn().mockResolvedValue({
      status: 200,
      ok: true,
      json: async () => ({ version: "p1", providers: [RADOX] }),
    });
    vi.stubGlobal("fetch", fetchMock);
    expect(await dyn.refreshDynamicProviders("https://cortex-ide.app", { force: true })).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("https://cortex-ide.app/api/v1/providers/sync/");
    expect(fetchMock.mock.calls[0][1].headers.Authorization).toBeUndefined();
    expect(dyn.getDynamicModel("dp/radoxai/radox/r1")?.contextWindow).toBe(64_000);
    expect(fs.existsSync(path.join(home, ".cortex", "cli", "dynamic_providers_cache.json"))).toBe(true);
  });

  it("sends the upstream id, the provider's auth and headers, and the merged extra body", async () => {
    const { dyn } = await importWithHome();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({ version: "p1", providers: [RADOX] }) }),
    );
    await dyn.refreshDynamicProviders("https://cortex-ide.app", { force: true });

    const calls: { url: string; init: RequestInit }[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init: RequestInit) => {
        calls.push({ url: String(url), init });
        return new Response(
          JSON.stringify({
            id: "c1",
            object: "chat.completion",
            created: 0,
            model: "radox/r1",
            choices: [{ index: 0, message: { role: "assistant", content: "hi" }, finish_reason: "stop" }],
            usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          }),
          { status: 200, headers: { "Content-Type": "application/json" } },
        );
      }),
    );
    const model = dyn.createDynamicModelFactory(() => "rk-secret")("dp/radoxai/radox/r1") as {
      doGenerate: (opts: unknown) => Promise<unknown>;
    };
    await model.doGenerate({ prompt: [{ role: "user", content: [{ type: "text", text: "hello" }] }] });

    expect(calls[0].url).toBe("https://api.radox.example/v1/chat/completions");
    const headers = new Headers(calls[0].init.headers as ConstructorParameters<typeof Headers>[0]);
    expect(headers.get("authorization")).toBe("Bearer rk-secret");
    expect(headers.get("x-team")).toBe("cortex");
    const body = JSON.parse(String(calls[0].init.body));
    expect(body.model).toBe("radox/r1");
    expect(body.top_k).toBe(20);
    expect(body.reasoning).toEqual({ enabled: true });
  });

  it("explains a missing key with the env var to set", async () => {
    const { dyn } = await importWithHome();
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => ({ version: "p1", providers: [RADOX] }) }),
    );
    await dyn.refreshDynamicProviders("https://cortex-ide.app", { force: true });
    expect(() => dyn.createDynamicModelFactory(() => undefined)("dp/radoxai/radox/r1")).toThrow(
      /CORTEX_DYN_RADOXAI_KEY/,
    );
  });
});
