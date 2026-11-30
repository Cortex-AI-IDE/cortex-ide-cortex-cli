import { describe, expect, it } from "vitest";
import { buildSystemPrompt, pickSubagentModel } from "./agent";

describe("pickSubagentModel", () => {
  it("runs built-in sub-agents on the chat's model outside xAI", () => {
    for (const agent of ["explore", "vision", "computer"]) {
      expect(pickSubagentModel(agent, "openrouter", "anthropic/claude-haiku-4.5")).toBe("anthropic/claude-haiku-4.5");
      expect(pickSubagentModel(agent, "anthropic", "claude-sonnet-5")).toBe("claude-sonnet-5");
    }
  });

  it("keeps xAI's own models for built-in sub-agents on xAI", () => {
    expect(pickSubagentModel("explore", "xai", "grok-4.20-non-reasoning")).toBe("grok-4.3");
    expect(pickSubagentModel("vision", "xai", "grok-3-mini")).toBe("grok-4.3");
  });

  it("uses a custom sub-agent's model, else the chat's", () => {
    expect(pickSubagentModel("research", "openrouter", "chat-model", "custom-model")).toBe("custom-model");
    expect(pickSubagentModel("general", "openrouter", "chat-model")).toBe("chat-model");
  });
});

describe("desktop control outside macOS", () => {
  it.skipIf(process.platform === "darwin")("leaves the computer tools and sub-agent out of the prompt", () => {
    for (const mode of ["agent", "plan", "ask"] as const) {
      const prompt = buildSystemPrompt(process.cwd(), mode, "off");
      expect(prompt).not.toMatch(/^- computer_/m);
      expect(prompt).not.toContain("computer sub-agent");
      expect(prompt).not.toContain("computer for host desktop");
    }
  });
});
