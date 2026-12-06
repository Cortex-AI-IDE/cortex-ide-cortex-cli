import type { ModelInfo, ReasoningEffort } from "../types/index";

/**
 * Local model metadata.
 *
 * The CLI no longer ships a hardcoded provider catalogue: model ids, context
 * windows and reasoning flags come from the Cortex server (`/api/v1/models/config/`)
 * and the server-published dynamic providers. This module keeps the small API
 * the rest of the code uses, so callers degrade cleanly when the server
 * catalogue is unavailable.
 */
export const MODELS: ModelInfo[] = [];

/** No local default: the active provider or the server catalogue decides. */
export const DEFAULT_MODEL = "";

export function normalizeModelId(modelId: string): string {
  return modelId.trim();
}

export function getModelInfo(_modelId: string): ModelInfo | undefined {
  return undefined;
}

export function getModelIds(): string[] {
  return [];
}

export function isKnownModelId(modelId: string): boolean {
  return !!getModelInfo(modelId);
}

export function getSupportedReasoningEfforts(_modelId: string): ReasoningEffort[] {
  return [];
}

export function getEffectiveReasoningEffort(
  _modelId: string,
  _override?: ReasoningEffort,
): ReasoningEffort | undefined {
  return undefined;
}
