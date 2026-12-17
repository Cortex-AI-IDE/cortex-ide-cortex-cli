/**
 * Colour maths in OKLab, Björn Ottosson's perceptual colour space. Mixing in
 * OKLab keeps a blend's hue and perceived lightness on a straight line, so a
 * tint of green over a dark background stays green instead of going grey-brown
 * the way an sRGB channel average does. Pure functions, no renderer.
 */

export type Lab = readonly [l: number, a: number, b: number];

const toLinear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number): number => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

export function hexToRgb(hex: string): [number, number, number] {
  const n = Number.parseInt(hex.slice(1, 7), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function rgbToHex(r: number, g: number, b: number): string {
  const channel = (v: number) =>
    Math.round(Math.max(0, Math.min(255, v)))
      .toString(16)
      .padStart(2, "0");
  return `#${channel(r)}${channel(g)}${channel(b)}`;
}

export function hexToLab(hex: string): Lab {
  const [r, g, b] = hexToRgb(hex).map((v) => toLinear(v / 255)) as [number, number, number];
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

export function labToHex([L, A, B]: Lab): string {
  const l = (L + 0.3963377774 * A + 0.2158037573 * B) ** 3;
  const m = (L - 0.1055613458 * A - 0.0638541728 * B) ** 3;
  const s = (L - 0.0894841775 * A - 1.291485548 * B) ** 3;
  const r = 4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
  const g = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
  const b = -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s;
  return rgbToHex(toGamma(r) * 255, toGamma(g) * 255, toGamma(b) * 255);
}

/** `amount` of `a` over `b`, blended in OKLab: 1 is all `a`, 0 is all `b`. */
export function mixOklab(a: string, b: string, amount: number): string {
  if (amount >= 1) return a.toLowerCase();
  if (amount <= 0) return b.toLowerCase();
  const x = hexToLab(a);
  const y = hexToLab(b);
  return labToHex([
    x[0] * amount + y[0] * (1 - amount),
    x[1] * amount + y[1] * (1 - amount),
    x[2] * amount + y[2] * (1 - amount),
  ]);
}

/** WCAG relative luminance, 0 (black) to 1 (white). */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((v) => toLinear(v / 255)) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** WCAG contrast ratio between two colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const x = luminance(a);
  const y = luminance(b);
  return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
}

/** The xterm-256 colour cube and grey ramp, for terminals without truecolor. */
const XTERM_256: string[] = (() => {
  const out: string[] = [];
  const level = (i: number) => (i === 0 ? 0 : 55 + i * 40);
  for (let r = 0; r < 6; r++)
    for (let g = 0; g < 6; g++) for (let b = 0; b < 6; b++) out.push(rgbToHex(level(r), level(g), level(b)));
  for (let i = 0; i < 24; i++) out.push(rgbToHex(8 + i * 10, 8 + i * 10, 8 + i * 10));
  return out;
})();

/** Nearest xterm-256 colour by OKLab distance. */
export function nearest256(hex: string): string {
  const [l, a, b] = hexToLab(hex);
  let best = XTERM_256[0] as string;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const candidate of XTERM_256) {
    const [cl, ca, cb] = hexToLab(candidate);
    const distance = (l - cl) ** 2 + (a - ca) ** 2 + (b - cb) ** 2;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = candidate;
    }
  }
  return best;
}

/**
 * `color`, moved toward `toward` in OKLab just far enough to reach `min`
 * contrast against `bg` (in 5% steps). Returns `color` unchanged when it
 * already reads; `toward` is normally the theme's text colour.
 */
export function ensureContrast(color: string, bg: string, toward: string, min = 4.5): string {
  if (contrast(color, bg) >= min) return color.toLowerCase();
  for (let step = 1; step <= 20; step++) {
    const candidate = mixOklab(toward, color, step / 20);
    if (contrast(candidate, bg) >= min) return candidate;
  }
  return toward.toLowerCase();
}
