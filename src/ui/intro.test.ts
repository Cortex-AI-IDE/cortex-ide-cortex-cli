import { describe, expect, it } from "vitest";
import { PROVIDER_IDS } from "../providers/registry";
import { API_KEY_PLACEHOLDERS, INTRO_SETUP_HINT, INTRO_SHORTCUTS, INTRO_TAGLINE, INTRO_TITLE } from "./intro";

describe("startup intro", () => {
  it("names the CLI with its main and sub name", () => {
    expect(INTRO_TITLE).toBe("CORTEX CLI");
    expect(INTRO_TAGLINE).toBe("Think Limitless. Build Beyond.");
  });

  it("tells the user setup is still pending", () => {
    expect(INTRO_SETUP_HINT).toContain("API key");
  });

  it("advertises the setup shortcuts in order", () => {
    expect(INTRO_SHORTCUTS.map((shortcut) => shortcut.command)).toEqual(["/key", "/provider", "/models", "/help"]);
  });

  it("keeps the shortcut row narrow enough for an 80 column terminal", () => {
    const row = INTRO_SHORTCUTS.map((shortcut) => `${shortcut.command} ${shortcut.label}`).join("  ");
    expect(row.length).toBeLessThan(70);
  });
});

describe("API key placeholders", () => {
  it("covers every provider in the registry", () => {
    for (const id of PROVIDER_IDS) {
      expect(API_KEY_PLACEHOLDERS[id], `missing placeholder for ${id}`).toBeTruthy();
    }
  });

  it("uses each vendor's real key prefix", () => {
    expect(API_KEY_PLACEHOLDERS.xai).toBe("xai-...");
    expect(API_KEY_PLACEHOLDERS.anthropic).toBe("sk-ant-...");
    expect(API_KEY_PLACEHOLDERS.openrouter).toBe("sk-or-v1-...");
  });
});
