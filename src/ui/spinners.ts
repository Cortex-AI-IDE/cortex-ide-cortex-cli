/**
 * Cortex tool spinners, ported from Cortex Desktop (src/ui/spinner.py and
 * spinner_demo.html).
 *
 * Two sizes share one set of names and colours:
 * - compact (this file): a fixed-width row of Unicode cells, each with its own
 *   brightness, for one-line tool spots. Widths never change within a kind so
 *   the text after a spinner stays put.
 * - large (spinner-draw.ts): true-colour pixel rendering for multi-line displays
 */

export type SpinnerKind =
  | "arc"
  | "dots"
  | "pulse"
  | "bars"
  | "orbit"
  | "grid"
  | "stack"
  | "pen"
  | "scatter"
  | "radar"
  | "download"
  | "check"
  | "nodes"
  | "todo"
  | "memory"
  | "compaction"
  | "mermaid"
  | "neural";

export const SPINNER_KINDS: readonly SpinnerKind[] = [
  "arc",
  "dots",
  "pulse",
  "bars",
  "orbit",
  "grid",
  "stack",
  "pen",
  "scatter",
  "radar",
  "download",
  "check",
  "nodes",
  "todo",
  "memory",
  "compaction",
  "mermaid",
  "neural",
];

/** Each spinner's colour from the design demo. */
export const SPINNER_COLORS: Record<SpinnerKind, string> = {
  arc: "#58a6ff",
  stack: "#79c0ff",
  orbit: "#3fb950",
  pen: "#56d364",
  bars: "#bc8cff",
  scatter: "#d2a8ff",
  radar: "#bc8cff",
  dots: "#f0883e",
  pulse: "#56d4dd",
  download: "#39c5cf",
  grid: "#7c6ce7",
  check: "#e3b341",
  todo: "#a89df0",
  nodes: "#ff7b72",
  neural: "#bc8cff",
  memory: "#3fb950",
  compaction: "#58a6ff",
  mermaid: "#58a6ff",
};

/** Desktop's fallback colour (tool_generic) for tools without a spinner of their own. */
export const GENERIC_SPINNER_COLOR = "#8b949e";

export interface SpinnerStyle {
  kind: SpinnerKind;
  color: string;
}

/** Frame interval for the terminal. 60ms for smooth 16fps animation. */
export const SPINNER_INTERVAL_MS = 60;

/** Spinner for the model "thinking" state (desktop: GridSpinner, thought). */
export const THINKING_SPINNER: SpinnerStyle = { kind: "grid", color: SPINNER_COLORS.grid };

/** Cortex CLI tool name → spinner, following desktop's _SPINNER_MAP. */
const TOOL_SPINNERS: Record<string, SpinnerKind> = {
  bash: "dots",
  process_logs: "dots",
  process_stop: "dots",
  process_list: "dots",
  read_file: "arc",
  delegation_read: "arc",
  delegation_list: "stack",
  schedule_list: "stack",
  schedule_read_log: "stack",
  edit_file: "orbit",
  write_file: "pen",
  generate_image: "pen",
  generate_video: "pen",
  grep: "bars",
  glob: "scatter",
  lsp: "radar",
  search_web: "pulse",
  search_x: "pulse",
  web_fetch: "download",
  task: "nodes",
  delegate: "nodes",
  todo_write: "todo",
  generate_plan: "check",
  schedule_create: "check",
  schedule_remove: "check",
  schedule_daemon_start: "check",
  schedule_daemon_stop: "check",
  schedule_daemon_status: "check",
  ask_user: "grid",
};

/** The CLI tools that show `kind` while running. */
export function toolsForSpinner(kind: SpinnerKind): string[] {
  return Object.keys(TOOL_SPINNERS).filter((tool) => TOOL_SPINNERS[tool] === kind);
}

/** Tools desktop has no spinner for fall back to the grid in the generic colour. */
export function spinnerForTool(toolName: string): SpinnerStyle {
  const kind = TOOL_SPINNERS[toolName];
  return kind ? { kind, color: SPINNER_COLORS[kind] } : { kind: "grid", color: GENERIC_SPINNER_COLOR };
}

// ── Easing functions ─────────────────────────────────────────────────────────

/** Smoothstep: 0→1 with smooth acceleration and deceleration. */
function smoothstep(t: number): number {
  t = Math.max(0, Math.min(1, t));
  return t * t * (3 - 2 * t);
}

/** Triangle wave: 0→1→0 linearly. */
function triangle(t: number): number {
  t = t % 1;
  return t < 0.5 ? t * 2 : (1 - t) * 2;
}

/** Wrap value to 0..1 range. */
function wrap01(v: number): number {
  return ((v % 1) + 1) % 1;
}

/** How far `angle` trails behind `head`, clockwise, in degrees. */
function behind(head: number, angle: number): number {
  return (((head - angle) % 360) + 360) % 360;
}

// ── Color utilities ──────────────────────────────────────────────────────────

function parseHex(hex: string): [number, number, number] | null {
  const m = hex.trim().match(/^#([0-9a-f]{6})$/i);
  if (!m) return null;
  const n = Number.parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** `color` at `alpha` over `background`, as an opaque hex (terminals have no alpha). */
export function blendColor(color: string, background: string, alpha: number): string {
  const fg = parseHex(color);
  const bg = parseHex(background);
  if (!fg || !bg) return color;
  const a = Math.max(0, Math.min(1, alpha));
  const mix = fg.map((v, i) => Math.round(v * a + bg[i] * (1 - a)));
  return `#${mix.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}

// ── Unicode shape characters ─────────────────────────────────────────────────

/** Arc segments for smooth circular motion (8 directions). */
const ARC_CHARS = ["◐", "◓", "◑", "◒", "◐", "◓", "◑", "◒"];

/** Bar characters for equalizer effect. */
const BAR_CHARS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

/** Check/progress characters. */
const CHECK_CHARS = ["○", "◐", "◑", "◒", "◓", "●"];

/** One terminal cell of a compact spinner. */
export interface SpinnerCell {
  char: string;
  /** Brightness 0..1 for colour blending. */
  alpha: number;
}

/** Spinner frame result. */
export interface SpinnerFrame {
  /** The cells left to right, always `SPINNER_WIDTH[kind]` of them. */
  cells: SpinnerCell[];
  /** The character(s) to display (the cells joined). */
  chars: string;
  /** Brightness 0..1 of the brightest cell. */
  alpha: number;
}

/** Cells per compact spinner; constant per kind. */
export const SPINNER_WIDTH: Record<SpinnerKind, number> = {
  arc: 1,
  dots: 3,
  pulse: 3,
  bars: 5,
  orbit: 2,
  grid: 3,
  stack: 4,
  pen: 4,
  scatter: 5,
  radar: 2,
  download: 2,
  check: 1,
  nodes: 1,
  todo: 1,
  memory: 1,
  compaction: 1,
  mermaid: 4,
  neural: 3,
};

/** A drawer's raw output: either glyphs at one brightness, or cells. */
type Drawn = { chars: string; alpha: number } | SpinnerCell[];

const cell = (char: string, alpha: number): SpinnerCell => ({ char, alpha: Math.max(0, Math.min(1, alpha)) });

/**
 * Last frame handed out per kind, so an unchanged frame keeps its identity.
 * Frames are shared: treat `cells` as read-only.
 */
const frameCache = new Map<SpinnerKind, { cells: SpinnerCell[]; frame: SpinnerFrame }>();

/** Do two frames look identical on screen? */
function sameCells(a: readonly SpinnerCell[], b: readonly SpinnerCell[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i].char !== b[i].char || a[i].alpha !== b[i].alpha) return false;
  }
  return true;
}

/** Eighth blocks, thinnest to full, for rows that fill left to right. */
const EIGHTHS = ["▏", "▎", "▍", "▌", "▋", "▊", "▉", "█"];

// ── Spinner implementations ──────────────────────────────────────────────────

/** ArcSpinner: sweeping arc with smooth rotation. */
function drawArc(t: number): Drawn {
  const angle = (t * 300) % 360;
  const idx = Math.floor(angle / 45) % 8;
  return { chars: ARC_CHARS[idx], alpha: 0.95 };
}

/** DotsSpinner: three chasing dots with size pulse. */
function drawDots(t: number): Drawn {
  const cycle = wrap01(t * 1.4);
  const idx = Math.floor(cycle * 3);
  const chars = ["·•●", "•●·", "●·•"][idx];
  return { chars, alpha: 0.9 };
}

/** PulseRing: a ring grows from the centre `· ∘ ○` and leaves as `( )`, fading. */
function drawPulse(t: number): Drawn {
  const r = wrap01(t * 0.85);
  const core = r < 0.25 ? "·" : r < 0.5 ? "∘" : r < 0.7 ? "○" : "◌";
  const coreAlpha = 1 - 0.75 * smoothstep(r);
  const edge = r >= 0.55 ? 0.25 + 0.7 * (1 - smoothstep((r - 0.55) / 0.45)) : 0;
  return edge > 0
    ? [cell("(", edge), cell(core, coreAlpha), cell(")", edge)]
    : [cell(" ", 0), cell(core, coreAlpha), cell(" ", 0)];
}

/** BarsSpinner: 5 equalizer bars with smooth sine; taller bars glow brighter. */
function drawBars(t: number): Drawn {
  const phases = [0.0, 0.28, 0.56, 0.84, 1.12];
  return phases.map((phase) => {
    const raw = 0.5 + 0.5 * Math.sin(t * 5.5 + phase * Math.PI * 2);
    return cell(BAR_CHARS[Math.floor(raw * 7)], 0.45 + 0.55 * raw);
  });
}

/** Quarter arcs clockwise from top-left, for rotating nodes. */
const ORBIT_ARCS = ["◜", "◝", "◞", "◟"];

/** OrbitSpinner: two nodes half a turn apart on one ring; the trailing one dimmer. */
function drawOrbit(t: number): Drawn {
  const angle = (t * 2.2 * 180) % 360;
  const idx = Math.floor(angle / 90) % 4;
  return [cell(ORBIT_ARCS[idx], 0.95), cell(ORBIT_ARCS[(idx + 2) % 4], 0.55)];
}

/** GridSpinner (thinking): three squares breathing out of phase, like the 3×3 grid. */
function drawGrid(t: number): Drawn {
  return [0, 1, 2].map((i) => {
    const s = 0.5 + 0.5 * Math.sin((t * 0.8 - i / 3) * Math.PI * 2);
    return cell(s > 0.55 ? "■" : "▪", 0.3 + 0.65 * s);
  });
}

/**
 * StackSpinner (Data Stack): four rows, one per cell, each filling left to right
 * with a stagger. A row never drops below the thinnest block, so the spinner is
 * never blank, not even on its first frame.
 */
function drawStack(t: number): Drawn {
  return [0, 1, 2, 3].map((i) => {
    const p = wrap01(t * 0.8 - i * 0.12);
    const v = p < 0.65 ? smoothstep(p / 0.65) : 1 - smoothstep((p - 0.65) / 0.35);
    return cell(EIGHTHS[Math.min(7, Math.floor(v * 8))], 0.3 + 0.65 * v);
  });
}

/** PenSpinner: the pen walks right drawing an ink line behind it, then starts over. */
function drawPen(t: number): Drawn {
  const pos = Math.floor(wrap01(t * 0.75) * 4);
  return [0, 1, 2, 3].map((j) => (j < pos ? cell("─", 0.4 + 0.15 * j) : j === pos ? cell("✎", 0.95) : cell(" ", 0)));
}

/** ScatterSpinner: particles fly out from the centre and come back. */
function drawScatter(t: number): Drawn {
  const spread = triangle(wrap01(t * 0.9));
  const r = Math.round(spread * 2);
  const out = [0, 1, 2, 3, 4].map(() => cell(" ", 0));
  if (r === 0) {
    out[2] = cell("•", 0.95);
  } else {
    out[2] = cell("·", 0.35);
    const a = 0.95 - 0.3 * (r - 1);
    out[2 - r] = cell(r === 1 ? "•" : "·", a);
    out[2 + r] = cell(r === 1 ? "•" : "·", a);
  }
  return out;
}

/** Quadrant circles clockwise from top-left, for a sweeping beam. */
const RADAR_SWEEP = ["◴", "◷", "◶", "◵"];

/** RadarSpinner: a clockwise sweep; the blip beside it flashes as the beam passes. */
function drawRadar(t: number): Drawn {
  const angle = (t * 220) % 360;
  const glow = 0.15 + 0.85 * (1 - behind(angle, 60) / 360) ** 3;
  return [cell(RADAR_SWEEP[Math.floor(angle / 90) % 4], 0.95), cell(glow > 0.4 ? "•" : "·", glow)];
}

/** DownloadSpinner: the arrow fades in as it drops and the base lights as it lands. */
function drawDownload(t: number): Drawn {
  const c = wrap01(t * 0.85);
  const arrow = c < 0.6 ? 0.25 + 0.7 * smoothstep(c / 0.6) : 0.95 - 0.6 * smoothstep((c - 0.6) / 0.4);
  const landed = c >= 0.55 && c < 0.8;
  return [cell(c < 0.2 ? "˙" : "↓", arrow), cell(landed ? "▂" : "▁", landed ? 0.95 : 0.3)];
}

/** CheckSpinner: rows filling left to right. */
function drawCheck(t: number): Drawn {
  const cycle = wrap01(t * 0.7);
  const idx = Math.floor(cycle * 6);
  const chars = CHECK_CHARS[idx];
  return { chars, alpha: 0.9 };
}

/** NodesSpinner: triangle nodes with sequential edge pulsing. */
function drawNodes(t: number): Drawn {
  const angle = (t * 0.4 * 180) % 360;
  const idx = Math.floor(angle / 120) % 3;
  const chars = ["△", "▷", "▽"][idx];
  return { chars, alpha: 0.85 };
}

/** TodoRingSpinner: full 360° spinning ring with trail. */
function drawTodo(t: number): Drawn {
  const angle = (t * 320) % 360;
  const idx = Math.floor(angle / 45) % 8;
  const chars = ["◐", "◓", "◑", "◒", "◐", "◓", "◑", "◒"][idx];
  return { chars, alpha: 0.92 };
}

/** MemorySpinner: three data blocks sliding. */
function drawMemory(t: number): Drawn {
  const wave = Math.sin(wrap01(t * 2.5) * Math.PI);
  const idx = Math.floor((wave + 1) * 2) % 4;
  const chars = ["▭", "▬", "▭", "▬"][idx];
  const alpha = 0.3 + 0.7 * Math.abs(wave);
  return { chars, alpha };
}

/** CompactionSpinner: rings compress inward. */
function drawCompaction(t: number): Drawn {
  const phase = wrap01(t * 1.8);
  const idx = Math.floor(phase * 4);
  const chars = ["◎", "◉", "◎", "◉"][idx];
  const alpha = phase < 0.7 ? 0.25 + 0.45 * smoothstep(phase / 0.7) : 0.7 - 0.45 * smoothstep((phase - 0.7) / 0.3);
  return { chars, alpha };
}

/** MermaidSpinner (workflow): four diamonds light up in turn with a fading trail. */
function drawMermaid(t: number): Drawn {
  const head = ((t * 375) % 360) / 90;
  return [0, 1, 2, 3].map((i) => {
    const d = (head - i + 4) % 4;
    return d < 1 ? cell("◆", 1 - d * 0.4) : cell("◇", Math.max(0.25, 0.6 - (d - 1) * 0.2));
  });
}

/** Neural constellation: a steady core with satellites breathing in and out. */
function drawNeural(t: number): Drawn {
  const satellite = (phase: number) => {
    const s = 0.5 + 0.5 * Math.sin((t * 1.4 + phase) * Math.PI * 2);
    return cell(["·", "∙", "•"][Math.min(2, Math.floor(s * 3))], 0.35 + 0.6 * s);
  };
  return [satellite(0), cell("●", 0.95), satellite(0.5)];
}

// ── Spinner dispatch ─────────────────────────────────────────────────────────

const SPINNER_DRAWERS: Record<SpinnerKind, (t: number) => Drawn> = {
  arc: drawArc,
  dots: drawDots,
  pulse: drawPulse,
  bars: drawBars,
  orbit: drawOrbit,
  grid: drawGrid,
  stack: drawStack,
  pen: drawPen,
  scatter: drawScatter,
  radar: drawRadar,
  download: drawDownload,
  check: drawCheck,
  nodes: drawNodes,
  todo: drawTodo,
  memory: drawMemory,
  compaction: drawCompaction,
  mermaid: drawMermaid,
  neural: drawNeural,
};

/** The spinner frame for `kind` at `t` seconds, padded or cut to `SPINNER_WIDTH[kind]` cells. */
export function spinnerFrame(kind: SpinnerKind, t: number): SpinnerFrame {
  const drawn = SPINNER_DRAWERS[kind](t);
  const cells = Array.isArray(drawn) ? drawn : Array.from(drawn.chars, (char) => cell(char, drawn.alpha));
  const width = SPINNER_WIDTH[kind];
  while (cells.length < width) cells.push(cell(" ", 0));
  cells.length = width;

  // Most spinners only have a handful of distinct frames, so at 60ms a tick
  // they would repaint identical output dozens of times a second. Handing back
  // the previous object when nothing visible changed lets useSyncExternalStore
  // see the same snapshot and skip the render (and the terminal write).
  const cached = frameCache.get(kind);
  if (cached && sameCells(cached.cells, cells)) return cached.frame;

  const frame: SpinnerFrame = {
    cells,
    chars: cells.map((c) => c.char).join(""),
    alpha: cells.reduce((max, c) => Math.max(max, c.alpha), 0),
  };
  frameCache.set(kind, { cells, frame });
  return frame;
}

/** The spinner characters for `kind` at `t` seconds. */
export function spinnerChars(kind: SpinnerKind, t: number): string {
  return spinnerFrame(kind, t).chars;
}

/** The spinner brightness for `kind` at `t` seconds. */
export function spinnerAlpha(kind: SpinnerKind, t: number): number {
  return spinnerFrame(kind, t).alpha;
}
