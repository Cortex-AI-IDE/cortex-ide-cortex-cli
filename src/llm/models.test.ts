import { describe, expect, it } from "vitest";
import { DEFAULT_MODEL, getEffectiveReasoningEffort, getModelIds, getModelInfo, normalizeModelId } from "./models";

describe("model metadata", () => {
  it("ships no local catalogue: the server is the source", () => {
    expect(DEFAULT_MODEL).toBe("");
    expect(getModelIds()).toEqual([]);
    expect(getModelInfo("grok-4.3")).toBeUndefined();
  });

  it("keeps model ids exactly as the server published them", () => {
    expect(normalizeModelId("  deepseek/deepseek-chat ")).toBe("deepseek/deepseek-chat");
    expect(normalizeModelId("dp/radoxai/gpt-x")).toBe("dp/radoxai/gpt-x");
  });

  it("has no local reasoning-effort metadata", () => {
    expect(getEffectiveReasoningEffort("deepseek-chat", "high")).toBeUndefined();
  });
});
