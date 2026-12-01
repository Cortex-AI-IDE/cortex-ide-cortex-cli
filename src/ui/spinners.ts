/**
 * Cortex tool spinners - crystal clear Unicode vector rendering.
 *
 * Ported from Cortex Desktop (src/ui/spinner.py and spinner_demo.html).
 *
 * Uses Unicode geometric shapes and box-drawing characters for crisp,
 * vector-like rendering in the terminal. Each spinner has smooth easing
 * and high frame rates for fluid animation.
 *
 * Two sizes share one set of names and colours:
 * - compact (this file): Unicode shapes for one-line tool spots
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

/** Sine ease: 0→1 with sinusoidal curve. */
function sineEase(t: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * t);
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

/** Degrees from radians, normalized 0..360. */
function deg(rad: number): number {
  return ((((rad * 180) / Math.PI) % 360) + 360) % 360;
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

/** Convert hex color to ANSI 256-color index (for terminals without true-color). */
function hexToAnsi256(hex: string): number {
  const rgb = parseHex(hex);
  if (!rgb) return 7; // white fallback
  const [r, g, b] = rgb;
  // 216 color cube (6x6x6)
  const ri = Math.round((r / 255) * 5);
  const gi = Math.round((g / 255) * 5);
  const bi = Math.round((b / 255) * 5);
  return 16 + 36 * ri + 6 * gi + bi;
}

// ── Unicode shape characters ─────────────────────────────────────────────────

/** Arc segments for smooth circular motion (8 directions). */
const ARC_CHARS = ["◐", "◓", "◑", "◒", "◐", "◓", "◑", "◒"];

/** Quarter-circle arcs for smooth rotation. */
const QUARTER_ARCS = ["╭", "╮", "╯", "╰"];

/** Half-circle arcs. */
const HALF_ARCS = ["◠", "◡", "◠", "◡"];

/** Full circle variants. */
const CIRCLE_CHARS = ["○", "◔", "◑", "◕", "●", "◕", "◑", "◔"];

/** Dot characters with varying fill. */
const DOT_CHARS = ["·", "•", "●", "◉"];

/** Bar characters for equalizer effect. */
const BAR_CHARS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

/** Arrow/chevron characters. */
const ARROW_CHARS = ["↓", "↙", "←", "↖", "↑", "↗", "→", "↘"];

/** Check/progress characters. */
const CHECK_CHARS = ["○", "◐", "◑", "◒", "◓", "●"];

/** Spinner frame result. */
export interface SpinnerFrame {
  /** The character(s) to display. */
  chars: string;
  /** Brightness 0..1 for color blending. */
  alpha: number;
}

// ── Spinner implementations ──────────────────────────────────────────────────

/** ArcSpinner: sweeping arc with smooth rotation. */
function drawArc(t: number): SpinnerFrame {
  const angle = (t * 300) % 360;
  const idx = Math.floor(angle / 45) % 8;
  return { chars: ARC_CHARS[idx], alpha: 0.95 };
}

/** DotsSpinner: three chasing dots with size pulse. */
function drawDots(t: number): SpinnerFrame {
  const cycle = wrap01(t * 1.4);
  const idx = Math.floor(cycle * 3);
  const chars = ["·•●", "•●·", "●·•"][idx];
  return { chars, alpha: 0.9 };
}

/** PulseRing: expanding ring with pulse effect. */
function drawPulse(t: number): SpinnerFrame {
  const phase = wrap01(t * 0.85);
  const idx = Math.floor(phase * 4);
  const chars = ["○", "◔", "◑", "◕"][idx];
  const alpha = 0.3 + 0.7 * (1 - phase);
  return { chars, alpha };
}

/** BarsSpinner: 5 equalizer bars with smooth sine. */
function drawBars(t: number): SpinnerFrame {
  const phases = [0.0, 0.28, 0.56, 0.84, 1.12];
  let chars = "";
  for (let i = 0; i < 5; i++) {
    const raw = 0.5 + 0.5 * Math.sin(t * 5.5 + phases[i] * Math.PI * 2);
    const height = Math.floor(raw * 7);
    chars += BAR_CHARS[height];
  }
  return { chars, alpha: 0.9 };
}

/** OrbitSpinner: two dots counter-orbiting. */
function drawOrbit(t: number): SpinnerFrame {
  const angle = (t * 2.2 * 180) % 360;
  const idx = Math.floor(angle / 45) % 8;
  return { chars: CIRCLE_CHARS[idx], alpha: 0.92 };
}

/** GridSpinner: 4×4 breathing grid (simplified for terminal). */
function drawGrid(t: number): SpinnerFrame {
  const phase = wrap01(t * 0.8);
  const idx = Math.floor(phase * 4);
  const chars = ["▦", "▥", "▤", "▣"][idx];
  return { chars, alpha: 0.85 };
}

/** StackSpinner: lines sweeping in from left. */
function drawStack(t: number): SpinnerFrame {
  const cycle = wrap01(t * 0.9);
  const lines = Math.floor(cycle * 4);
  const chars = "▬".repeat(Math.max(1, lines));
  return { chars, alpha: 0.3 + 0.65 * cycle };
}

/** PenSpinner: pen nib with ink trail. */
function drawPen(t: number): SpinnerFrame {
  const raw = wrap01(t * 0.75);
  const idx = Math.floor(raw * 4);
  const chars = ["✎", "✏", "✎", "✏"][idx];
  return { chars, alpha: 0.92 };
}

/** ScatterSpinner: 6 particles scatter then contract. */
function drawScatter(t: number): SpinnerFrame {
  const cycle = wrap01(t * 0.9);
  const idx = Math.floor(cycle * 6);
  const chars = ["⊹", "⊺", "⊻", "⊼", "⊽", "⊾"][idx];
  const alpha = cycle < 0.5 ? 0.2 + 0.75 * smoothstep(cycle * 2) : 0.95 - 0.75 * smoothstep((cycle - 0.5) * 2);
  return { chars, alpha };
}

/** RadarSpinner: radar sweep with trail. */
function drawRadar(t: number): SpinnerFrame {
  const angle = (t * 220) % 360;
  const idx = Math.floor(angle / 45) % 8;
  const chars = ["◐", "◓", "◑", "◒", "◐", "◓", "◑", "◒"][idx];
  return { chars, alpha: 0.9 };
}

/** DownloadSpinner: chevron arrow descending. */
function drawDownload(t: number): SpinnerFrame {
  const cycle = wrap01(t * 0.85);
  const idx = Math.floor(cycle * 4);
  const chars = ["↓", "⇓", "↓", "⇓"][idx];
  const alpha = 0.3 + 0.65 * (1 - Math.abs(cycle - 0.5) * 2);
  return { chars, alpha };
}

/** CheckSpinner: rows filling left to right. */
function drawCheck(t: number): SpinnerFrame {
  const cycle = wrap01(t * 0.7);
  const idx = Math.floor(cycle * 6);
  const chars = CHECK_CHARS[idx];
  return { chars, alpha: 0.9 };
}

/** NodesSpinner: triangle nodes with sequential edge pulsing. */
function drawNodes(t: number): SpinnerFrame {
  const angle = (t * 0.4 * 180) % 360;
  const idx = Math.floor(angle / 120) % 3;
  const chars = ["△", "▷", "▽"][idx];
  return { chars, alpha: 0.85 };
}

/** TodoRingSpinner: full 360° spinning ring with trail. */
function drawTodo(t: number): SpinnerFrame {
  const angle = (t * 320) % 360;
  const idx = Math.floor(angle / 45) % 8;
  const chars = ["◐", "◓", "◑", "◒", "◐", "◓", "◑", "◒"][idx];
  return { chars, alpha: 0.92 };
}

/** MemorySpinner: three data blocks sliding. */
function drawMemory(t: number): SpinnerFrame {
  const wave = Math.sin(wrap01(t * 2.5) * Math.PI);
  const idx = Math.floor((wave + 1) * 2) % 4;
  const chars = ["▭", "▬", "▭", "▬"][idx];
  const alpha = 0.3 + 0.7 * Math.abs(wave);
  return { chars, alpha };
}

/** CompactionSpinner: rings compress inward. */
function drawCompaction(t: number): SpinnerFrame {
  const phase = wrap01(t * 1.8);
  const idx = Math.floor(phase * 4);
  const chars = ["◎", "◉", "◎", "◉"][idx];
  const alpha = phase < 0.7 ? 0.25 + 0.45 * smoothstep(phase / 0.7) : 0.7 - 0.45 * smoothstep((phase - 0.7) / 0.3);
  return { chars, alpha };
}

/** MermaidSpinner: four diamond nodes breathing. */
function drawMermaid(t: number): SpinnerFrame {
  const angle = (t * 375) % 360;
  const idx = Math.floor(angle / 90) % 4;
  const chars = ["◇", "◆", "◇", "◆"][idx];
  const alpha = 0.4 + 0.6 * Math.abs(Math.sin((angle * Math.PI) / 180));
  return { chars, alpha };
}

/** NeuralSpinner: vector space with converging dots. */
function drawNeural(t: number): SpinnerFrame {
  const pulse = 0.5 + 0.5 * Math.sin(t * 2.8 * Math.PI);
  const idx = Math.floor(pulse * 4) % 4;
  const chars = ["◌", "◍", "◎", "●"][idx];
  const alpha = 0.55 + 0.4 * pulse;
  return { chars, alpha };
}

// ── Spinner dispatch ─────────────────────────────────────────────────────────

const SPINNER_DRAWERS: Record<SpinnerKind, (t: number) => SpinnerFrame> = {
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

/** The spinner frame for `kind` at `t` seconds. */
export function spinnerFrame(kind: SpinnerKind, t: number): SpinnerFrame {
  return SPINNER_DRAWERS[kind](t);
}

/** The spinner characters for `kind` at `t` seconds. */
export function spinnerChars(kind: SpinnerKind, t: number): string {
  return SPINNER_DRAWERS[kind](t).chars;
}

/** The spinner brightness for `kind` at `t` seconds. */
export function spinnerAlpha(kind: SpinnerKind, t: number): number {
  return SPINNER_DRAWERS[kind](t).alpha;
}
