import { generateText, type LanguageModel } from "ai";
import { getAnyModelInfo } from "../providers/catalog";
import { createDynamicModelFactory } from "../providers/dynamic";
import { createSdkProvider, getDefaultModelForProvider, type ProviderId } from "../providers/registry";
import type { ModelInfo } from "../types/index";
import { getCurrentModel, getDynamicKey } from "../utils/settings";
import { normalizeModelId } from "./models";

export type LlmChatModel = LanguageModel;
export type LlmResponsesModel = LanguageModel;
export type RuntimeModel = LanguageModel;

/**
 * A provider is callable with a model id. `responses` is optional: only a
 * provider that exposes the Responses API has it (the server catalogue decides
 * whether a model needs it).
 */
export interface LlmProvider {
  (modelId: string): LlmChatModel;
  responses?: (modelId: string) => LlmChatModel;
}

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
}

export function createProvider(apiKey: string, baseURL?: string, providerId: ProviderId = "openrouter"): LlmProvider {
  const sdk = (
    providerId === "dynamic"
      ? createDynamicModelFactory((slug) => getDynamicKey(slug))
      : createSdkProvider(providerId, { apiKey, baseURL })
  ) as (modelId: string) => LlmChatModel;
  return sdk as LlmProvider;
}

function auxiliaryModelId(providerId: ProviderId): string {
  return getCurrentModel() || getDefaultModelForProvider(providerId);
}

export function resolveModelRuntime(provider: LlmProvider, requestedModelId: string): ResolvedModelRuntime {
  const modelId = normalizeModelId(requestedModelId);
  // xAI's own list first, then the server catalog and server providers: the
  // agent needs every model's context window, or compaction never runs.
  const modelInfo = getAnyModelInfo(modelId);
  return {
    model: modelInfo?.responsesOnly && provider.responses ? provider.responses(modelId) : provider(modelId),
    modelId,
    modelInfo,
  };
}

export async function generateTitle(
  provider: LlmProvider,
  userMessage: string,
  providerId: ProviderId = "openrouter",
): Promise<GeneratedTitle> {
  const runtime = resolveModelRuntime(provider, auxiliaryModelId(providerId));
  try {
    const { text, usage } = await generateText({
      model: runtime.model,
      temperature: 0.5,
      ...(runtime.modelInfo?.supportsMaxOutputTokens === false ? {} : { maxOutputTokens: 60 }),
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
  providerId: ProviderId = "openrouter",
): Promise<GeneratedRecap> {
  const runtime = resolveModelRuntime(provider, auxiliaryModelId(providerId));
  try {
    const { text, usage } = await generateText({
      model: runtime.model,
      abortSignal: signal,
      temperature: 0.3,
      ...(runtime.modelInfo?.supportsMaxOutputTokens === false ? {} : { maxOutputTokens: 120 }),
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
