import { describe, expect, it } from "vitest";
import { DEFAULT_THEME_ID, dark, isKnownThemeId, mixHex, resolveTheme, THEME_OPTIONS } from "./theme";

const HEX = /^#[0-9a-f]{6}$/i;

describe("theme catalogue", () => {
  it("offers Cortex's own theme first plus the desktop app's 16", () => {
    expect(THEME_OPTIONS[0]?.id).toBe(DEFAULT_THEME_ID);
    expect(THEME_OPTIONS).toHaveLength(17);
    expect(THEME_OPTIONS.filter((o) => o.group === "accessibility").map((o) => o.label)).toEqual([
      "High Contrast Dark",
      "High Contrast Light",
      "Distinct Colors Dark",
      "Distinct Colors Light",
    ]);
  });

  it("fills every colour of every theme with a hex value", () => {
    const keys = Object.keys(dark);
    for (const option of THEME_OPTIONS) {
      expect(Object.keys(option.theme).sort()).toEqual([...keys].sort());
      for (const value of Object.values(option.theme)) expect(value).toMatch(HEX);
    }
  });

  it("falls back to Cortex's theme for an unknown or missing id", () => {
    expect(resolveTheme(undefined)).toBe(dark);
    expect(resolveTheme("no-such-theme")).toBe(dark);
    expect(resolveTheme("nord").background).toBe("#2e3440");
    expect(isKnownThemeId("dracula")).toBe(true);
    expect(isKnownThemeId("nope")).toBe(false);
  });

  it("mixes two colours", () => {
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#808080");
    expect(mixHex("#ff0000", "#0000ff", 1)).toBe("#ff0000");
  });
});
