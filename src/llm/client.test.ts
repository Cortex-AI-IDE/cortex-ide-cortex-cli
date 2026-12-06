import type { generateText } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { generateRecap, resolveModelRuntime } from "./client";

const mockGenerateText = vi.hoisted(() => vi.fn());

vi.mock("ai", () => ({ generateText: mockGenerateText }));
vi.mock("../utils/settings", () => ({
  getCurrentModel: () => "deepseek-chat",
  getDynamicKey: () => undefined,
  getReasoningEffortForModel: () => undefined,
}));

describe("client", () => {
  const mockProvider = ((modelId: string) => ({ modelId })) as never;

  describe("generateRecap", () => {
    beforeEach(() => mockGenerateText.mockReset());

    it("generates a normalized recap with the recap prompt contract", async () => {
      const signal = new AbortController().signal;
      mockGenerateText.mockResolvedValue({
        text: ' "Wrapped up the parser fix. Next step is wiring the new recap banner." ',
        usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18 },
      } as Awaited<ReturnType<typeof generateText>>);

      const result = await generateRecap(mockProvider, "transcript body", signal);

      expect(result).toEqual({
        recap: "Wrapped up the parser fix. Next step is wiring the new recap banner.",
        modelId: "deepseek-chat",
        usage: { inputTokens: 11, outputTokens: 7, totalTokens: 18 },
      });
      expect(mockGenerateText).toHaveBeenCalledWith(
        expect.objectContaining({
          abortSignal: signal,
          maxOutputTokens: 120,
          prompt: "transcript body",
          system: expect.stringContaining("Maximum 3 sentences total"),
        }),
      );
    });
  });

  describe("resolveModelRuntime", () => {
    afterEach(() => vi.restoreAllMocks());

    it("passes the model id through untouched", () => {
      const runtime = resolveModelRuntime(mockProvider, "deepseek/deepseek-chat");
      expect(runtime.modelId).toBe("deepseek/deepseek-chat");
    });
  });
});
