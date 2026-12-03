import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProvider } from "../llm/client";
import {
  createSdkProvider,
  getDefaultModelForProvider,
  getProviderModels,
  PROVIDER_IDS,
  PROVIDER_REGISTRY,
  requireProviderId,
  resolveProviderId,
} from "./registry";

describe("provider registry", () => {
  it("defines every provider id with label, key env and defaults", () => {
    for (const id of PROVIDER_IDS) {
      const def = PROVIDER_REGISTRY[id];
      expect(def.id).toBe(id);
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.apiKeyEnv.length).toBeGreaterThan(0);
      if (id !== "custom") {
        expect(def.defaultBaseUrl).not.toBe("");
        expect(def.defaultModel).not.toBe("");
        expect(def.models.length).toBeGreaterThan(0);
      }
    }
  });

  it("resolves ids and aliases case-insensitively", () => {
    expect(resolveProviderId("openai")).toBe("openai");
    expect(resolveProviderId("DeepSeek")).toBe("deepseek");
    expect(resolveProviderId("grok")).toBeNull();
    expect(resolveProviderId("claude")).toBe("anthropic");
    expect(resolveProviderId("dashscope")).toBe("qwen");
    expect(resolveProviderId("nope")).toBeNull();
    expect(() => requireProviderId("nope")).toThrow(/Unknown provider/);
    expect(requireProviderId("qwen")).toBe("qwen");
  });

  it("builds a working openai-compatible model for third-party providers", () => {
    const sdk = createSdkProvider("deepseek", { apiKey: "test-key" }) as (id: string) => { modelId: string };
    const model = sdk("deepseek-chat");
    expect(model.modelId).toBe("deepseek-chat");
  });

  it("exposes per-provider catalogs and defaults", () => {
    expect(getProviderModels("xai").length).toBeGreaterThan(0);
    expect(getProviderModels("openai").some((m) => m.id === "gpt-5.4")).toBe(true);
    expect(getProviderModels("anthropic").some((m) => m.id === "claude-sonnet-5-5")).toBe(true);
    expect(getDefaultModelForProvider("deepseek")).toBe("deepseek-chat");
    expect(getDefaultModelForProvider("qwen")).toBe("qwen-max");
    expect(getDefaultModelForProvider("mimo")).toBe("mimo-v2-flash");
    expect(getProviderModels("custom")).toEqual([]);
  });

  it("requires a base url for the custom provider", () => {
    expect(() => createSdkProvider("custom", { apiKey: "k" })).toThrow(/base URL/);
  });
});

describe("createProvider facade", () => {
  it("returns the real xAI provider for xai", () => {
    const provider = createProvider("test-key", undefined, "xai");
    expect(typeof provider.responses).toBe("function");
    expect(typeof provider.image).toBe("function");
  });

  it("chat works for non-xAI providers while xAI-only features throw", () => {
    const provider = createProvider("test-key", undefined, "openai");
    const model = provider("gpt-5.4") as { modelId: string };
    expect(model.modelId).toBe("gpt-5.4");
    expect(() => provider.responses("grok-4.3")).toThrow(/does not support/);
    expect(() => provider.image("grok-imagine-image")).toThrow(/does not support/);
    expect(() => provider.tools.webSearch()).toThrow(/does not support/);
  });
});

describe("provider-aware settings", () => {
  const envKeys = ["CORTEX_PROVIDER", "OPENAI_API_KEY", "OPENAI_BASE_URL", "DEEPSEEK_API_KEY", "DEEPSEEK_BASE_URL"];
  const saved: Record<string, string | undefined> = Object.fromEntries(envKeys.map((k) => [k, process.env[k]]));

  // An empty home, so keys saved in the real ~/.cortex/cli/user-settings.json
  // cannot answer for the environment these tests set up.
  let home = "";
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-registry-home-"));
    vi.stubEnv("HOME", home);
    vi.stubEnv("USERPROFILE", home);
    vi.resetModules();
    vi.doMock("os", async () => {
      const actual = await vi.importActual<typeof import("os")>("os");
      return { ...actual, default: { ...actual, homedir: () => home }, homedir: () => home };
    });
  });

  afterEach(() => {
    for (const key of envKeys) {
      if (saved[key] === undefined) delete process.env[key];
      else process.env[key] = saved[key];
    }
    vi.unstubAllEnvs();
    vi.doUnmock("os");
    vi.resetModules();
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("reads provider and api key from the environment", async () => {
    process.env.CORTEX_PROVIDER = "openai";
    process.env.OPENAI_API_KEY = "sk-test";
    delete process.env.OPENAI_BASE_URL;
    const { getApiKey, getBaseURL, getProviderId } = await import("../utils/settings");
    expect(getProviderId()).toBe("openai");
    expect(getApiKey()).toBe("sk-test");
    expect(getBaseURL()).toBe("https://api.openai.com/v1");
  });

  it("falls back to the provider default base url and reports a missing key", async () => {
    process.env.CORTEX_PROVIDER = "deepseek";
    delete process.env.DEEPSEEK_API_KEY;
    const { getApiKey, getProviderId } = await import("../utils/settings");
    expect(getProviderId()).toBe("deepseek");
    expect(getApiKey()).toBeUndefined();
  });

  it("reads a base url override from the provider's own env var", async () => {
    process.env.CORTEX_PROVIDER = "deepseek";
    process.env.DEEPSEEK_BASE_URL = "https://proxy.example/v1";
    const { getBaseURL } = await import("../utils/settings");
    expect(getBaseURL()).toBe("https://proxy.example/v1");
  });
});
