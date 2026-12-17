import { describe, expect, it } from "vitest";
import { contrast, hexToLab } from "./color/oklab";
import {
  CLASSIC_THEME_ID,
  classic,
  DEFAULT_THEME_ID,
  dark,
  isKnownThemeId,
  mixHex,
  resolveTheme,
  THEME_OPTIONS,
  tokensFor,
} from "./theme";

const HEX = /^#[0-9a-f]{6}$/i;

describe("theme catalogue", () => {
  it("offers Cortex's own theme first, then Cortex Classic, plus the desktop app's 16", () => {
    expect(THEME_OPTIONS[0]?.id).toBe(DEFAULT_THEME_ID);
    expect(THEME_OPTIONS[1]?.id).toBe(CLASSIC_THEME_ID);
    expect(resolveTheme(CLASSIC_THEME_ID)).toBe(classic);
    expect(THEME_OPTIONS).toHaveLength(18);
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

  it("mixes two colours in OKLab", () => {
    expect(mixHex("#ffffff", "#000000", 0.5)).toBe("#636363");
    expect(mixHex("#ff0000", "#0000ff", 1)).toBe("#ff0000");
  });

  it("keeps the default theme readable", () => {
    expect(contrast(dark.text, dark.background)).toBeGreaterThanOrEqual(7);
    expect(contrast(dark.textMuted, dark.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark.accent, dark.background)).toBeGreaterThanOrEqual(4.5);
    expect(contrast(dark.text, dark.backgroundElement)).toBeGreaterThanOrEqual(7);
  });
});

describe("theme tokens", () => {
  it("gives every theme tokens, with unknown ids falling back to the default", () => {
    for (const option of THEME_OPTIONS) expect(tokensFor(option.id).text.base).toMatch(HEX);
    expect(tokensFor("no-such-theme")).toBe(tokensFor(DEFAULT_THEME_ID));
  });

  it("orders every scale from the background toward the foreground", () => {
    for (const option of THEME_OPTIONS) {
      const k = tokensFor(option.id);
      const towardFg = hexToLab(k.text.base)[0] > hexToLab(k.background.base)[0] ? 1 : -1;
      for (const scale of [k.accent, k.signal, k.feedback.ok, k.feedback.error]) {
        expect(scale).toHaveLength(12);
        // Steps 1-9 move away from the background in lightness for every theme, dark or light.
        const bgL = hexToLab(k.background.base)[0];
        const distance = scale.slice(0, 9).map((c) => (hexToLab(c)[0] - bgL) * towardFg);
        for (let i = 1; i < distance.length; i++)
          expect(distance[i]).toBeGreaterThanOrEqual((distance[i - 1] ?? 0) - 1e-3);
      }
    }
  });
});
