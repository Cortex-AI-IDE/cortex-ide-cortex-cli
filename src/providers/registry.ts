import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { createXai } from "@ai-sdk/xai";
import { MODELS } from "../llm/models";
import type { ModelInfo } from "../types/index";

/**
 * Provider registry for Cortex CLI.
 *
 * Every provider is BYOK: the active provider is selected with `--provider`,
 * the CORTEX_PROVIDER env var, or the `provider` field in settings.json, and
 * the API key comes from the provider's own env var or from
 * `providers.<id>.apiKey` in ~/.cortex/cli/user-settings.json.
 */
export type ProviderId =
  | "xai"
  | "openai"
  | "anthropic"
  | "openrouter"
  | "google"
  | "deepseek"
  | "qwen"
  | "mimo"
  | "custom"
  | "dynamic";

export interface ProviderDefinition {
  id: ProviderId;
  /** Human-readable label used in CLI output. */
  label: string;
  /** Environment variable that carries the API key for this provider. */
  apiKeyEnv: string;
  /** Environment variable that overrides this provider's base URL. */
  baseUrlEnv: string;
  /** Default OpenAI-compatible (or native) base URL. Empty for `custom`. */
  defaultBaseUrl: string;
  /** Model used when no model is configured anywhere. Empty for `custom`. */
  defaultModel: string;
  /** Catalog shown by the `models` command. */
  models: ModelInfo[];
}

function model(id: string, name: string, contextWindow: number, description: string): ModelInfo {
  return { id, name, contextWindow, inputPrice: 0, outputPrice: 0, reasoning: false, description };
}

export const PROVIDER_REGISTRY: Record<ProviderId, ProviderDefinition> = {
  xai: {
    id: "xai",
    label: "xAI",
    apiKeyEnv: "XAI_API_KEY",
    baseUrlEnv: "XAI_BASE_URL",
    defaultBaseUrl: "https://api.x.ai/v1",
    defaultModel: "grok-4.3",
    models: MODELS,
  },
  openai: {
    id: "openai",
    label: "OpenAI",
    apiKeyEnv: "OPENAI_API_KEY",
    baseUrlEnv: "OPENAI_BASE_URL",
    defaultBaseUrl: "https://api.openai.com/v1",
    defaultModel: "gpt-5.4",
    models: [
      model("gpt-5.4", "GPT-5.4", 400_000, "Flagship general-purpose model with computer-use capabilities"),
      model("gpt-5.5", "GPT-5.5", 400_000, "Newer GPT-5 series model"),
      model("gpt-5.4-nano", "GPT-5.4 nano", 400_000, "Cheapest GPT-5.4-class model for high-volume tasks"),
    ],
  },
  anthropic: {
    id: "anthropic",
    label: "Anthropic (Claude)",
    apiKeyEnv: "ANTHROPIC_API_KEY",
    baseUrlEnv: "ANTHROPIC_BASE_URL",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    defaultModel: "claude-sonnet-5",
    models: [
      model("claude-sonnet-5", "Claude Sonnet 5", 1_000_000, "Balanced Claude model"),
      model("claude-sonnet-5-5", "Claude Sonnet 5.5", 200_000, "Recommended balance of capability and speed"),
      model("claude-opus-5-5", "Claude Opus 5.5", 200_000, "Most capable Claude model for complex work"),
      model("claude-fable-5-1", "Claude Fable 5.1", 200_000, "High-capability general model"),
    ],
  },
  openrouter: {
    id: "openrouter",
    label: "OpenRouter",
    apiKeyEnv: "OPENROUTER_API_KEY",
    baseUrlEnv: "OPENROUTER_BASE_URL",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    // Desktop's OpenRouterProvider.DEFAULT_MODEL.
    defaultModel: "anthropic/claude-haiku-4.5",
    models: [
      model(
        "anthropic/claude-haiku-4.5",
        "Claude Haiku 4.5 (OpenRouter)",
        200_000,
        "Fast, low-cost Claude via OpenRouter",
      ),
      model("deepseek/deepseek-chat", "DeepSeek Chat (OpenRouter)", 128_000, "DeepSeek via OpenRouter"),
      model("qwen/qwen3-coder", "Qwen3 Coder (OpenRouter)", 128_000, "Coding-specialized Qwen model via OpenRouter"),
      model("xiaomi/mimo-v2.5", "Xiaomi MiMo V2.5 (OpenRouter)", 128_000, "Xiaomi omnimodal model via OpenRouter"),
      model(
        "anthropic/claude-sonnet-5-5",
        "Claude Sonnet 5.5 (OpenRouter)",
        200_000,
        "Anthropic Claude via OpenRouter",
      ),
    ],
  },
  google: {
    id: "google",
    label: "Google Gemini",
    apiKeyEnv: "GEMINI_API_KEY",
    baseUrlEnv: "GEMINI_BASE_URL",
    // Desktop's GoogleProvider uses AI Studio's OpenAI-compatible endpoint too.
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    defaultModel: "gemini-3.5-flash",
    models: [
      model("gemini-3.5-flash", "Gemini 3.5 Flash", 1_048_576, "Fast, free on AI Studio keys"),
      model("gemini-3.6-flash", "Gemini 3.6 Flash", 1_048_576, "Newer Flash model"),
      model("gemini-2.5-pro", "Gemini 2.5 Pro", 1_048_576, "Pro model (paid AI Studio plan)"),
    ],
  },
  deepseek: {
    id: "deepseek",
    label: "DeepSeek",
    apiKeyEnv: "DEEPSEEK_API_KEY",
    baseUrlEnv: "DEEPSEEK_BASE_URL",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    defaultModel: "deepseek-chat",
    models: [
      model("deepseek-chat", "DeepSeek Chat", 128_000, "General chat model (stable alias)"),
      model("deepseek-reasoner", "DeepSeek Reasoner", 128_000, "Reasoning model (stable alias)"),
    ],
  },
  qwen: {
    id: "qwen",
    label: "Alibaba Qwen (DashScope)",
    apiKeyEnv: "DASHSCOPE_API_KEY",
    baseUrlEnv: "DASHSCOPE_BASE_URL",
    defaultBaseUrl: "https://dashscope.aliyuncs.com/compatible-mode/v1",
    defaultModel: "qwen-max",
    models: [
      model("qwen-max", "Qwen Max", 131_072, "Flagship Qwen model via DashScope compatible mode"),
      model("qwen-plus", "Qwen Plus", 131_072, "Balanced Qwen model via DashScope compatible mode"),
    ],
  },
  mimo: {
    id: "mimo",
    label: "Xiaomi MiMo",
    apiKeyEnv: "MIMO_API_KEY",
    baseUrlEnv: "MIMO_BASE_URL",
    defaultBaseUrl: "https://api.xiaomimimo.com/v1",
    defaultModel: "mimo-v2-flash",
    models: [
      model("mimo-v2-flash", "MiMo V2 Flash", 128_000, "Fast MoE model (309B total / 15B active)"),
      model("mimo-v2.5", "MiMo V2.5", 128_000, "Native omnimodal flagship model"),
    ],
  },
  dynamic: {
    id: "dynamic",
    // Server-defined providers (dp/<slug>/<model>, providers/dynamic.ts).
    // Each one keeps its own key and base URL, so these fields are display only.
    label: "Cortex server providers",
    apiKeyEnv: "CORTEX_DYN_<SLUG>_KEY",
    baseUrlEnv: "CORTEX_DYN_BASE_URL",
    defaultBaseUrl: "",
    defaultModel: "",
    models: [],
  },
  custom: {
    id: "custom",
    label: "Custom OpenAI-compatible",
    apiKeyEnv: "OPENAI_COMPATIBLE_API_KEY",
    baseUrlEnv: "OPENAI_COMPATIBLE_BASE_URL",
    defaultBaseUrl: "",
    defaultModel: "",
    models: [],
  },
};

/**
 * Desktop's chat-provider order (ProviderRegistry._CHAT_PROVIDERS), then xAI and custom.
 * The key dialog lists the server's provider directory instead (providers/key-providers.ts)
 * and falls back to this order, minus xAI and custom, only when there is no catalog.
 */
export const PROVIDER_IDS: ProviderId[] = [
  "openrouter",
  "anthropic",
  "openai",
  "google",
  "deepseek",
  "qwen",
  "mimo",
  "xai",
  "custom",
];

/** Provider used when nothing is configured and no legacy xAI key exists. */
export const DEFAULT_PROVIDER_ID: ProviderId = "openrouter";

/** Friendly aliases accepted by --provider / CORTEX_PROVIDER. */
const PROVIDER_ALIASES: Record<string, ProviderId> = {
  gpt: "openai",
  claude: "anthropic",
  dashscope: "qwen",
  alibaba: "qwen",
  gemini: "google",
  openai_compatible: "custom",
  "openai-compatible": "custom",
};

export function resolveProviderId(value: string): ProviderId | null {
  const key = value.trim().toLowerCase();
  if (key in PROVIDER_REGISTRY) return key as ProviderId;
  if (key in PROVIDER_ALIASES) return PROVIDER_ALIASES[key];
  return null;
}

export function requireProviderId(value: string): ProviderId {
  const id = resolveProviderId(value);
  if (!id) {
    throw new Error(`Unknown provider "${value}". Valid providers: ${PROVIDER_IDS.join(", ")}`);
  }
  return id;
}

export function getProviderModels(id: ProviderId): ModelInfo[] {
  return PROVIDER_REGISTRY[id].models;
}

export function getDefaultModelForProvider(id: ProviderId): string {
  return PROVIDER_REGISTRY[id].defaultModel;
}

/**
 * Build the underlying AI SDK provider for the given id.
 * xAI, OpenAI and Anthropic use their official SDKs; everything else goes
 * through the OpenAI-compatible adapter (OpenRouter, DeepSeek, Qwen,
 * MiMo, Ollama, LM Studio, vLLM, ...).
 */
export function createSdkProvider(id: ProviderId, options: { apiKey: string; baseURL?: string }): unknown {
  const def = PROVIDER_REGISTRY[id];
  const baseURL = options.baseURL || def.defaultBaseUrl || undefined;
  switch (id) {
    case "xai":
      return createXai({ apiKey: options.apiKey, baseURL });
    case "openai": {
      const provider = createOpenAI({ apiKey: options.apiKey, baseURL });
      // Use chat completions: the SDK's default call routes gpt-* models to the
      // Responses API, which proxies and OpenAI-compatible gateways often lack.
      return (modelId: string) => provider.chat(modelId);
    }
    case "anthropic":
      return createAnthropic({ apiKey: options.apiKey, baseURL });
    default: {
      if (!baseURL) {
        throw new Error("The custom provider requires a base URL. Pass --base-url or set OPENAI_COMPATIBLE_BASE_URL.");
      }
      return createOpenAICompatible({
        name: id,
        baseURL,
        apiKey: options.apiKey || undefined,
      });
    }
  }
}
