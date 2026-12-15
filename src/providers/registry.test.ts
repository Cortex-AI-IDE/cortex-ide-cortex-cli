import { describe, expect, it } from "vitest";
import { createProvider } from "../llm/client";
import {
  createSdkProvider,
  getDefaultModelForProvider,
  getProviderModels,
  MIMO_TOKEN_PLAN_BASE_URL,
  PROVIDER_IDS,
  PROVIDER_REGISTRY,
  QWEN_TOKEN_PLAN_BASE_URL,
  requireProviderId,
  resolveProviderBaseUrl,
  resolveProviderId,
} from "./registry";

describe("provider registry", () => {
  it("defines every provider id with label, key env and defaults", () => {
    for (const id of PROVIDER_IDS) {
      const def = PROVIDER_REGISTRY[id];
      expect(def.id).toBe(id);
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.apiKeyEnv.length).toBeGreaterThan(0);
      if (id !== "dynamic") {
        expect(def.defaultBaseUrl).not.toBe("");
        expect(def.defaultModel).not.toBe("");
        expect(def.models.length).toBeGreaterThan(0);
      }
    }
  });

  it("does not expose the old grok-era providers", () => {
    expect(resolveProviderId("xai")).toBeNull();
    expect(resolveProviderId("grok")).toBeNull();
    expect(resolveProviderId("custom")).toBeNull();
    expect(PROVIDER_IDS).not.toContain("xai");
    expect(PROVIDER_IDS).not.toContain("custom");
  });

  it("resolves ids and aliases case-insensitively", () => {
    expect(resolveProviderId("openai")).toBe("openai");
    expect(resolveProviderId("DeepSeek")).toBe("deepseek");
    expect(resolveProviderId("claude")).toBe("anthropic");
    expect(resolveProviderId("dashscope")).toBe("qwen");
    expect(resolveProviderId("nope")).toBeNull();
    expect(() => requireProviderId("nope")).toThrow(/Unknown provider/);
    expect(requireProviderId("qwen")).toBe("qwen");
  });

  it("builds a working openai-compatible model for third-party providers", () => {
    const sdk = createSdkProvider("deepseek", { apiKey: "test-key" }) as (id: string) => { modelId: string };
    expect(sdk("deepseek-chat").modelId).toBe("deepseek-chat");
  });

  it("exposes per-provider catalogs and defaults", () => {
    expect(getProviderModels("openai").some((m) => m.id === "gpt-5.4")).toBe(true);
    expect(getProviderModels("anthropic").some((m) => m.id === "claude-sonnet-5-5")).toBe(true);
    expect(getDefaultModelForProvider("deepseek")).toBe("deepseek-chat");
    expect(getDefaultModelForProvider("qwen")).toBe("qwen-max");
    expect(getDefaultModelForProvider("mimo")).toBe("mimo-v2-flash");
  });
});

describe("createProvider", () => {
  it("returns a callable provider for the desktop-aligned providers", () => {
    const provider = createProvider("test-key", undefined, "openai");
    expect(typeof provider).toBe("function");
    expect((provider("gpt-5.4") as unknown as { modelId: string }).modelId).toBe("gpt-5.4");
  });
});

describe("MiMo key hosts", () => {
  it("uses the token-plan host for tp- keys and the standard host for sk- keys", () => {
    expect(resolveProviderBaseUrl("mimo", "tp-abc", "https://api.xiaomimimo.com/v1")).toBe(MIMO_TOKEN_PLAN_BASE_URL);
    expect(resolveProviderBaseUrl("mimo", "sk-abc", "https://api.xiaomimimo.com/v1")).toBe(
      "https://api.xiaomimimo.com/v1",
    );
  });

  it("keeps an explicit base URL override", () => {
    expect(resolveProviderBaseUrl("mimo", "tp-abc", "https://proxy.test/v1")).toBe("https://proxy.test/v1");
  });
});

describe("Alibaba Token Plan routing", () => {
  const intl = "https://dashscope-intl.aliyuncs.com/compatible-mode/v1";

  it("sends sk-sp- keys to the Token Plan host, as Desktop does", () => {
    expect(resolveProviderBaseUrl("qwen", "sk-sp-abc")).toBe(QWEN_TOKEN_PLAN_BASE_URL);
    expect(resolveProviderBaseUrl("qwen", "sk-sp-abc", intl)).toBe(QWEN_TOKEN_PLAN_BASE_URL);
    expect(resolveProviderBaseUrl("qwen", "sk-sp-abc", "https://dashscope.aliyuncs.com/compatible-mode/v1")).toBe(
      QWEN_TOKEN_PLAN_BASE_URL,
    );
  });

  it("sends ordinary keys to the international host", () => {
    expect(resolveProviderBaseUrl("qwen", "sk-abc")).toBe(intl);
  });

  it("keeps an explicit other host", () => {
    expect(resolveProviderBaseUrl("qwen", "sk-sp-abc", "https://proxy.test/v1")).toBe("https://proxy.test/v1");
  });
});
