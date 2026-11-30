import { createXai } from "@ai-sdk/xai";
import { generateText } from "ai";
import { getAnyModelInfo } from "../providers/catalog";
import { createDynamicModelFactory } from "../providers/dynamic";
import { createSdkProvider, type ProviderId } from "../providers/registry";
import type { ModelInfo, ReasoningEffort } from "../types/index";
import { getCurrentModel, getDynamicKey, getReasoningEffortForModel } from "../utils/settings";
import { getEffectiveReasoningEffort, normalizeModelId } from "./models";

export type LlmProvider = ReturnType<typeof createXai>;
export type LlmChatModel = ReturnType<LlmProvider>;
export type LlmResponsesModel = ReturnType<LlmProvider["responses"]>;
export type RuntimeModel = LlmChatModel | LlmResponsesModel;

const DEFAULT_TITLE_MODEL = "grok-4.20-non-reasoning";

interface GeneratedTextResult {
  modelId: string;
  usage?: {
    totalTokens?: number;
    inputTokens?: number;
    outputTokens?: number;
  };
}

export interface GeneratedTitle extends GeneratedTextResult {
  title: string;
}

export interface GeneratedRecap extends GeneratedTextResult {
  recap: string;
}

export interface ResolvedModelRuntime {
  model: RuntimeModel;
  modelId: string;
  modelInfo?: ModelInfo;
  providerOptions?: {
    xai: {
      reasoningEffort: ReasoningEffort;
    };
  };
}

export function createProvider(apiKey: string, baseURL?: string, providerId: ProviderId = "xai"): LlmProvider {
  if (providerId === "xai") {
    return createXai({
      apiKey,
      baseURL: baseURL || process.env.XAI_BASE_URL || "https://api.x.ai/v1",
    });
  }

  const sdk = (
    providerId === "dynamic"
      ? createDynamicModelFactory((slug) => getDynamicKey(slug))
      : createSdkProvider(providerId, { apiKey, baseURL })
  ) as (modelId: string) => unknown;
  const unsupported = (feature: string) => (): never => {
    throw new Error(`The ${providerId} provider does not support ${feature}. Switch to the xai provider to use it.`);
  };
  // Facade for non-xAI providers: chat completions work, while the xAI-only
  // surfaces (Responses API, X/web search, image and video generation) throw a clear error
  // if they are ever reached. Tool registration also gates them.
  const facade = ((modelId: string) => sdk(modelId)) as unknown as LlmProvider;
  Object.assign(facade, {
    responses: unsupported("the Responses API and X search"),
    image: unsupported("image generation"),
    video: unsupported("video generation"),
    tools: {
      webSearch: unsupported("web search"),
      xSearch: unsupported("X search"),
    },
  });
  return facade;
}

function auxiliaryModelId(providerId: ProviderId): string {
  if (providerId === "xai") return DEFAULT_TITLE_MODEL;
  return getCurrentModel() || DEFAULT_TITLE_MODEL;
}

export function resolveModelRuntime(provider: LlmProvider, requestedModelId: string): ResolvedModelRuntime {
  const modelId = normalizeModelId(requestedModelId);
  // xAI's own list first, then the server catalog and server providers: the
  // agent needs every model's context window, or compaction never runs.
  const modelInfo = getAnyModelInfo(modelId);
  const reasoningEffort = getEffectiveReasoningEffort(modelId, getReasoningEffortForModel(modelId));

  return {
    model: modelInfo?.responsesOnly && provider.responses ? provider.responses(modelId) : provider(modelId),
    modelId,
    modelInfo,
    providerOptions: reasoningEffort
      ? {
          xai: {
            reasoningEffort,
          },
        }
      : undefined,
  };
}

export async function generateTitle(
  provider: LlmProvider,
  userMessage: string,
  providerId: ProviderId = "xai",
): Promise<GeneratedTitle> {
  const runtime = resolveModelRuntime(provider, auxiliaryModelId(providerId));
  try {
    const { text, usage } = await generateText({
      model: runtime.model,
      temperature: 0.5,
      ...(runtime.modelInfo?.supportsMaxOutputTokens === false ? {} : { maxOutputTokens: 60 }),
      ...(runtime.providerOptions ? { providerOptions: runtime.providerOptions } : {}),
      system: [
        "You are a title generator. Output ONLY a short title. Nothing else.",
        "Rules:",
        "- Single line, ≤50 characters",
        "- Use the same language as the user message",
        "- Focus on the main topic or intent",
        "- Keep technical terms, filenames, numbers exact",
        "- Remove filler words (the, this, my, a, an)",
        "- Never use tools or explain anything",
        "- If the message is a greeting, output something like 'Quick chat'",
      ].join("\n"),
      prompt: userMessage,
    });
    return {
      title: text?.trim().replace(/^["']|["']$/g, "") || "New session",
      modelId: runtime.modelId,
      usage,
    };
  } catch {
    return { title: "New session", modelId: runtime.modelId };
  }
}

export async function generateRecap(
  provider: LlmProvider,
  transcript: string,
  signal?: AbortSignal,
  providerId: ProviderId = "xai",
): Promise<GeneratedRecap> {
  const runtime = resolveModelRuntime(provider, auxiliaryModelId(providerId));
  try {
    const { text, usage } = await generateText({
      model: runtime.model,
      abortSignal: signal,
      temperature: 0.3,
      ...(runtime.modelInfo?.supportsMaxOutputTokens === false ? {} : { maxOutputTokens: 120 }),
      ...(runtime.providerOptions ? { providerOptions: runtime.providerOptions } : {}),
      system: [
        "You write terse coding-session recaps.",
        "Output ONLY the recap text. No bullets, headings, labels, or preamble.",
        "Rules:",
        "- Maximum 3 sentences total",
        "- Focus on what changed, what remains, and the most useful next step",
        "- Preserve exact file paths, function names, errors, and technical terms when present",
        "- Avoid filler, hedging, and repetition",
        "- Never mention being an AI, assistant, or summarizer",
      ].join("\n"),
      prompt: transcript,
    });
    return {
      recap: normalizeRecap(text),
      modelId: runtime.modelId,
      usage,
    };
  } catch {
    return { recap: "", modelId: runtime.modelId };
  }
}

function normalizeRecap(value: string | undefined): string {
  return (value ?? "")
    .trim()
    .replace(/^["']|["']$/g, "")
    .replace(/\s+/g, " ");
}
