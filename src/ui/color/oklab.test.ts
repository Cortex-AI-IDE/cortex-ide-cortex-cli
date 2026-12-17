import { describe, expect, it } from "vitest";
import { contrast, ensureContrast, hexToLab, labToHex, mixOklab, nearest256 } from "./oklab";

describe("oklab", () => {
  it("round-trips hex through OKLab", () => {
    for (const hex of ["#000000", "#ffffff", "#9ba9ff", "#0d1014", "#f2807f", "#86d993"]) {
      expect(labToHex(hexToLab(hex))).toBe(hex);
    }
  });

  it("puts white at L=1 and black at L=0", () => {
    expect(hexToLab("#ffffff")[0]).toBeCloseTo(1, 4);
    expect(hexToLab("#000000")[0]).toBeCloseTo(0, 4);
  });

  it("mixes at the ends exactly and keeps the midpoint perceptual", () => {
    expect(mixOklab("#FF0000", "#0000ff", 1)).toBe("#ff0000");
    expect(mixOklab("#ff0000", "#0000FF", 0)).toBe("#0000ff");
    // Perceptual mid-grey, darker than the sRGB average #808080.
    expect(mixOklab("#ffffff", "#000000", 0.5)).toBe("#636363");
  });

  it("keeps a tint's hue: green over near-black stays green", () => {
    const tint = mixOklab("#86d993", "#0d1014", 0.2);
    const [, a] = hexToLab(tint);
    expect(a).toBeLessThan(-0.01); // negative a = green side
  });

  it("measures WCAG contrast", () => {
    expect(contrast("#ffffff", "#000000")).toBeCloseTo(21, 1);
    expect(contrast("#dde2ea", "#0d1014")).toBeCloseTo(14.7, 1);
  });

  it("snaps to the xterm-256 palette", () => {
    expect(nearest256("#ff0000")).toBe("#ff0000");
    expect(nearest256("#0d1014")).toMatch(/^#[0-9a-f]{6}$/);
  });

  it("lifts a colour just enough to reach a contrast floor", () => {
    expect(ensureContrast("#dde2ea", "#0d1014", "#ffffff")).toBe("#dde2ea");
    const lifted = ensureContrast("#268bd2", "#fdf6e3", "#073642");
    expect(contrast(lifted, "#fdf6e3")).toBeGreaterThanOrEqual(4.5);
    expect(contrast(lifted, "#fdf6e3")).toBeLessThan(7);
  });
});
