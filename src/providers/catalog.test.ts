import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

const SAMPLE = {
  version: "v1",
  groups: [
    { label: "Auto", provider: "auto", models: [{ id: "auto", name: "Auto" }] },
    {
      label: "Anthropic, Claude",
      provider: "anthropic",
      models: [
        {
          id: "claude-opus-5-5",
          name: "Claude Opus 5.5",
          context_window: 1_000_000,
          max_output_tokens: 64_000,
          supports_vision: true,
          supports_thinking: true,
          price_in: 5,
          price_out: 25,
          aliases: ["opus"],
        },
        { id: "", name: "broken row" },
        { id: "claude-old", name: "Claude Old", is_deprecated: true, replacement_model_id: "claude-opus-5-5" },
      ],
    },
    { label: "OpenRouter, xAI", provider: "openrouter", models: [{ id: "x-ai/grok-4.7", name: "Grok 4.7" }] },
    { label: "Alibaba, Qwen", provider: "alibaba", models: [{ id: "qwen3.8-max", name: "Qwen3.8 Max" }] },
    { label: "Mistral OCR", provider: "mistral", models: [{ id: "mistral-ocr", name: "OCR" }] },
  ],
};

const tempDirs: string[] = [];

function tempHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-catalog-home-"));
  tempDirs.push(dir);
  return dir;
}

function writeJson(file: string, data: unknown): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data));
}

async function importWithHome(home: string) {
  // os.homedir() reads HOME on Linux; setting it too keeps the real
  // ~/.cortex out even if the module mock is not applied.
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.resetModules();
  vi.doMock("os", async () => {
    const actual = await vi.importActual<typeof import("os")>("os");
    return { ...actual, homedir: () => home };
  });
  return import("./catalog");
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.doUnmock("os");
  vi.resetModules();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("parseModelConfig", () => {
  it("keeps chat providers, maps Desktop slugs, and drops bad rows", async () => {
    const { parseModelConfig } = await importWithHome(tempHome());
    const catalog = parseModelConfig(SAMPLE);
    expect(catalog?.groups.map((g) => [g.label, g.provider])).toEqual([
      ["Anthropic, Claude", "anthropic"],
      ["OpenRouter, xAI", "openrouter"],
      ["Alibaba, Qwen", "qwen"],
    ]);
    const opus = catalog?.byId.get("claude-opus-5-5");
    expect(opus).toMatchObject({ contextWindow: 1_000_000, vision: true, thinking: true, priceIn: 5 });
    expect(catalog?.byId.get("opus")?.id).toBe("claude-opus-5-5");
    expect(catalog?.byId.get("claude-old")?.deprecated?.replacement).toBe("claude-opus-5-5");
    expect(catalog?.byId.has("auto")).toBe(false);
  });

  it("keeps the server's BYOK provider directory in its order", async () => {
    const { parseModelConfig } = await importWithHome(tempHome());
    const catalog = parseModelConfig({
      ...SAMPLE,
      providers: [
        { slug: "openrouter", name: "OpenRouter", kind: "byok", sort_order: 50, key_prefix_hint: "sk-or-" },
        { slug: "auto", name: "Auto", kind: "router", togglable: false, sort_order: 0 },
        {
          slug: "alibaba",
          name: "Qwen",
          description: "Alibaba Model Studio",
          kind: "byok",
          sort_order: 60,
          signup_url: "https://example.test/keys",
        },
        { slug: "mistral", name: "Mistral", kind: "subscription", togglable: false, sort_order: 90 },
        { slug: "deepseek", name: "DeepSeek", kind: "byok", sort_order: 20 },
        { slug: "unknown-vendor", name: "Unknown", kind: "byok", sort_order: 5 },
      ],
    });
    expect(catalog?.directory.map((p) => [p.slug, p.provider])).toEqual([
      ["deepseek", "deepseek"],
      ["openrouter", "openrouter"],
      ["alibaba", "qwen"],
    ]);
    expect(catalog?.directory[1].keyHint).toBe("sk-or-");
    expect(catalog?.directory[2]).toMatchObject({
      description: "Alibaba Model Studio",
      signupUrl: "https://example.test/keys",
    });
    expect(parseModelConfig(SAMPLE)?.directory).toEqual([]);
  });

  it("rejects payloads without usable groups", async () => {
    const { parseModelConfig } = await importWithHome(tempHome());
    expect(parseModelConfig(null)).toBeNull();
    expect(parseModelConfig({ groups: [] })).toBeNull();
    expect(parseModelConfig({ groups: [{ provider: "auto", models: [{ id: "a", name: "A" }] }] })).toBeNull();
  });
});

describe("catalog cache and routing", () => {
  it("falls back to Cortex Desktop's cache when the CLI has none", async () => {
    const home = tempHome();
    writeJson(path.join(home, ".cortex", "model_config_cache.json"), SAMPLE);
    const catalog = await importWithHome(home);
    expect(catalog.getCatalogSource()).toBe("desktop-cache");
    expect(catalog.providerForModel("x-ai/grok-4.7")).toBe("openrouter");
    expect(catalog.providerForModel("qwen3.8-max")).toBe("qwen");
    expect(catalog.providerForModel("grok-4.3")).toBe("xai");
    expect(catalog.providerForModel("my-local-llama")).toBeUndefined();
  });

  it("lists the catalog's models per provider and keeps built-in lists for uncovered providers", async () => {
    const home = tempHome();
    writeJson(path.join(home, ".cortex", "cli", "model_config_cache.json"), SAMPLE);
    const catalog = await importWithHome(home);
    expect(catalog.modelsForProvider("anthropic").map((m) => m.id)).toEqual(["claude-opus-5-5", "claude-old"]);
    expect(catalog.modelsForProvider("deepseek").length).toBeGreaterThan(0);
    const labels = catalog.getModelGroups().map((g) => g.label);
    expect(labels.slice(0, 3)).toEqual(["Anthropic, Claude", "OpenRouter, xAI", "Alibaba, Qwen"]);
    expect(labels).toContain("xAI");
    expect(catalog.getAnyModelInfo("claude-opus-5-5")?.contextWindow).toBe(1_000_000);
  });
});

describe("model runtime limits", () => {
  it("gives the agent a catalog model's context window, so compaction can run", async () => {
    const home = tempHome();
    writeJson(path.join(home, ".cortex", "cli", "model_config_cache.json"), SAMPLE);
    await importWithHome(home);
    const { resolveModelRuntime } = await import("../llm/client");
    const fakeProvider = ((id: string) => ({ id })) as unknown as Parameters<typeof resolveModelRuntime>[0];
    expect(resolveModelRuntime(fakeProvider, "claude-opus-5-5").modelInfo?.contextWindow).toBe(1_000_000);
    expect(resolveModelRuntime(fakeProvider, "grok-4.3").modelInfo?.id).toBe("grok-4.3");
  });
});

describe("refreshCatalog", () => {
  it("fetches the public catalog, caches it, and tells listeners", async () => {
    const home = tempHome();
    const fetchMock = vi.fn().mockResolvedValue({ status: 200, ok: true, json: async () => SAMPLE });
    vi.stubGlobal("fetch", fetchMock);
    const catalog = await importWithHome(home);
    const heard = vi.fn();
    catalog.onCatalogChange(heard);

    expect(await catalog.refreshCatalog({ force: true })).toBe(true);
    expect(fetchMock.mock.calls[0][0]).toBe("https://cortex-ide.app/api/v1/models/config/");
    expect(fetchMock.mock.calls[0][1].headers["X-Cortex-Client"]).toBe("cli");
    expect(heard).toHaveBeenCalledOnce();
    expect(fs.existsSync(path.join(home, ".cortex", "cli", "model_config_cache.json"))).toBe(true);
    expect(catalog.getCatalogSource()).toBe("server");
  });

  it("sends the cached version as an ETag and keeps the catalog on 304 or when offline", async () => {
    const home = tempHome();
    writeJson(path.join(home, ".cortex", "cli", "model_config_cache.json"), SAMPLE);
    const fetchMock = vi.fn().mockResolvedValueOnce({ status: 304, ok: false });
    vi.stubGlobal("fetch", fetchMock);
    const catalog = await importWithHome(home);

    expect(await catalog.refreshCatalog({ force: true })).toBe(false);
    expect(fetchMock.mock.calls[0][1].headers["If-None-Match"]).toBe('"v1"');

    fetchMock.mockRejectedValueOnce(new Error("offline"));
    expect(await catalog.refreshCatalog({ force: true })).toBe(false);
    expect(catalog.getCatalog()?.version).toBe("v1");
  });

  it("respects CORTEX_SERVER_URL", async () => {
    vi.stubEnv("CORTEX_SERVER_URL", "http://localhost:8000/");
    const fetchMock = vi.fn().mockResolvedValue({ status: 500, ok: false });
    vi.stubGlobal("fetch", fetchMock);
    const catalog = await importWithHome(tempHome());
    await catalog.refreshCatalog({ force: true });
    expect(fetchMock.mock.calls[0][0]).toBe("http://localhost:8000/api/v1/models/config/");
  });
});

describe("model selection per provider", () => {
  async function importSettings(home: string) {
    // Project settings live under the current directory; point it at the temp
    // home so the repo's own .cortex/cli/settings.json cannot leak in.
    vi.spyOn(process, "cwd").mockReturnValue(home);
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.resetModules();
    vi.doMock("os", async () => {
      const actual = await vi.importActual<typeof import("os")>("os");
      return { ...actual, homedir: () => home };
    });
    return import("../utils/settings");
  }

  it("ignores a saved model that belongs to another provider", async () => {
    const home = tempHome();
    for (const name of ["CORTEX_PROVIDER", "CORTEX_MODEL", "OPENROUTER_API_KEY"]) vi.stubEnv(name, "");
    writeJson(path.join(home, ".cortex", "cli", "model_config_cache.json"), SAMPLE);
    writeJson(path.join(home, ".cortex", "cli", "user-settings.json"), {
      provider: "openrouter",
      defaultModel: "grok-4.3",
    });
    const settings = await importSettings(home);
    // grok-4.3 is xAI's id; OpenRouter gets its own (catalog) model instead.
    expect(settings.getCurrentModel()).toBe("x-ai/grok-4.7");
  });

  it("remembers each provider's model and makes the picked provider active", async () => {
    const home = tempHome();
    for (const name of ["CORTEX_PROVIDER", "CORTEX_MODEL"]) vi.stubEnv(name, "");
    writeJson(path.join(home, ".cortex", "cli", "model_config_cache.json"), SAMPLE);
    const settings = await importSettings(home);
    settings.saveModelSelection("anthropic", "claude-opus-5-5");
    expect(settings.getProviderId()).toBe("anthropic");
    expect(settings.getCurrentModel()).toBe("claude-opus-5-5");
    expect(settings.modelFitsProvider("claude-opus-5-5", "openrouter")).toBe(false);
    expect(settings.modelFitsProvider("my-local-llama", "openrouter")).toBe(true);
  });
});
