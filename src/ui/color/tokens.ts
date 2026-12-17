import { mixOklab } from "./oklab";

/** One colour set per theme, the same fields as the desktop app's `color_themes.py`. */
export interface Palette {
  bg: string;
  bgAlt: string;
  surface: string;
  surface2: string;
  border: string;
  fg: string;
  fgDim: string;
  muted: string;
  accent: string;
  selection: string;
  red: string;
  green: string;
  yellow: string;
  orange: string;
  blue: string;
  purple: string;
  cyan: string;
  kw: string;
  str: string;
  fn: string;
  num: string;
  cmt: string;
  type: string;
}

/** Steps 1..12 of one hue, from nearly the background (1) to nearly the foreground (12); 9 is the hue itself. */
export type Scale = readonly [
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
  string,
];

/**
 * How far each step sits from the background (steps 1-8) or toward the
 * foreground (10-12), blended in OKLab. The same table for every theme, so a
 * light theme gets the mirrored ramp for free: its background is light.
 *
 * Roles by step: 1-2 washes behind text, 3-5 component fills (diff rows,
 * chips), 6-8 borders and rules, 9 the hue, 10 hover, 11-12 text on tinted fills.
 */
const TOWARD_HUE = [0.06, 0.1, 0.15, 0.2, 0.28, 0.38, 0.5, 0.7] as const;
const TOWARD_FG = [0.15, 0.35, 0.7] as const;

export function scale(hue: string, bg: string, fg: string): Scale {
  return [
    ...TOWARD_HUE.map((amount) => mixOklab(hue, bg, amount)),
    hue.toLowerCase(),
    ...TOWARD_FG.map((amount) => mixOklab(fg, hue, amount)),
  ] as unknown as Scale;
}

/** A colour `n` steps along its scale (positive = toward the foreground), clamped to 1..12. */
export function step(s: Scale, from: number, n: number): string {
  const index = Math.max(1, Math.min(12, from + n));
  return s[index - 1] as string;
}

/**
 * Colours by what they are for, not by what they look like. New UI reads
 * these; the flat `Theme` keys in ui/theme.ts are derived from them.
 */
export interface Tokens {
  text: {
    base: string;
    muted: string;
    /** Rails, separators, hints. Never body text. */
    faint: string;
    /** On an accent fill. */
    onAccent: string;
  };
  background: {
    base: string;
    /** Behind code blocks and quiet panels. */
    alt: string;
    raised: { base: string; high: string; max: string };
    selection: string;
  };
  border: { base: string; active: string };
  /** "You can act on this": links, focus, the active choice, heading bars. */
  accent: Scale;
  /** "This is happening now": a running tool, a streaming turn. Leaves when the work ends. */
  signal: Scale;
  feedback: { ok: Scale; warn: Scale; error: Scale };
  hue: { red: Scale; green: Scale; yellow: Scale; orange: Scale; blue: Scale; purple: Scale; cyan: Scale };
  syntax: { keyword: string; string: string; function: string; number: string; comment: string; type: string };
}

export function tokensFrom(p: Palette): Tokens {
  const s = (hue: string) => scale(hue, p.bg, p.fg);
  const red = s(p.red);
  const green = s(p.green);
  const yellow = s(p.yellow);
  return {
    text: {
      base: p.fg,
      muted: p.muted,
      faint: mixOklab(p.muted, p.bg, 0.65),
      onAccent: p.bg,
    },
    background: {
      base: p.bg,
      alt: p.bgAlt,
      raised: { base: p.surface, high: p.surface2, max: mixOklab(p.fg, p.surface2, 0.06) },
      selection: p.selection,
    },
    border: { base: p.border, active: p.muted },
    accent: s(p.accent),
    signal: s(p.cyan),
    feedback: { ok: green, warn: yellow, error: red },
    hue: { red, green, yellow, orange: s(p.orange), blue: s(p.blue), purple: s(p.purple), cyan: s(p.cyan) },
    syntax: { keyword: p.kw, string: p.str, function: p.fn, number: p.num, comment: p.cmt, type: p.type },
  };
}
