/**
 * Cortex tool spinners. The compact set uses an original radar animation from
 * spinner-radar.ts: a head sweeps a 4×4 dot grid clockwise, leaving a fading
 * trail. The grid is painted as fixed-width braille cells, each with its own
 * brightness, so the head glows and the trail dims without shifting the text
 * that follows. Every kind keeps a constant width.
 *
 * The large set (spinner-draw.ts) remains the true-colour pixel renderer used
 * by the spinner lab and demo.
 */

import { radarBrailleFrame, radarLevels } from "./spinner-radar.js";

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

/** Bar characters for equalizer effect. */
const BAR_CHARS = ["▁", "▂", "▃", "▄", "▅", "▆", "▇", "█"];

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

/** Cells per compact spinner; constant per kind so trailing text never moves. */
export const SPINNER_WIDTH: Record<SpinnerKind, number> = {
  arc: 2,
  dots: 2,
  pulse: 2,
  bars: 5,
  orbit: 2,
  grid: 2,
  stack: 4,
  pen: 2,
  scatter: 2,
  radar: 2,
  download: 2,
  check: 2,
  nodes: 2,
  todo: 2,
  memory: 2,
  compaction: 2,
  mermaid: 2,
  neural: 2,
};

/** A drawer's raw output: either glyphs at one brightness, or cells. */
type Drawn = { chars: string; alpha: number } | SpinnerCell[];

/**
 * Brightness is quantised to 16 steps. A smooth radar level would change on
 * every 60 ms tick and defeat the frame cache below, repainting the terminal
 * continuously. Sixteen steps still read as a fading trail, and keep identical
 * frames sharing one object.
 */
const ALPHA_STEPS = 16;
const cell = (char: string, alpha: number): SpinnerCell => ({
  char,
  alpha: Math.round(Math.max(0, Math.min(1, alpha)) * ALPHA_STEPS) / ALPHA_STEPS,
});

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

/**
 * Radar cell painter. The 4×4 grid becomes two braille cells whose lit dots
 * follow the sweep. Widths stay fixed per kind, so text after a spinner never
 * moves. `phase` offsets the sweep so tools read as distinct motions.
 */
function drawRadarGrid(t: number, loop: number, phase = 0): Drawn {
  const frame = radarBrailleFrame(t + phase * loop, loop);
  return Array.from(frame.chars, (char) => cell(char, 0.3 + 0.7 * frame.alpha));
}

/** ArcSpinner: radar sweep at reading speed. */
function drawArc(t: number): Drawn {
  return drawRadarGrid(t, 1.6);
}

/** DotsSpinner: the same sweep, faster, for shell commands. */
function drawDots(t: number): Drawn {
  return drawRadarGrid(t, 0.9);
}

/** PulseRing: the radar grid with a slow, breathing loop. */
function drawPulse(t: number): Drawn {
  return drawRadarGrid(t, 1.2);
}

/** BarsSpinner: five equalizer bars driven by the radar level. */
function drawBars(t: number): Drawn {
  const levels = radarLevels(t, 0.8);
  return Array.from({ length: 5 }, (_, i) => {
    const col = Math.min(3, Math.floor((i * 4) / 5));
    const level = Math.max(levels[col], levels[col + 4], levels[col + 8], levels[col + 12]);
    return cell(BAR_CHARS[Math.min(7, Math.floor(level * 7))], 0.35 + 0.65 * level);
  });
}

/** OrbitSpinner: two radar cells, the second half a loop behind. */
function drawOrbit(t: number): Drawn {
  return drawRadarGrid(t, 1.1, 0.5);
}

/** GridSpinner (thinking): the full radar sweep, the default waiting motion. */
function drawGrid(t: number): Drawn {
  return drawRadarGrid(t, 1.6);
}

/** StackSpinner: four rows of radar levels, never blank. */
function drawStack(t: number): Drawn {
  const levels = radarLevels(t, 1.3);
  return [0, 1, 2, 3].map((i) => {
    const level = Math.max(levels[i], levels[i + 4], levels[i + 8], levels[i + 12]);
    return cell(EIGHTHS[Math.min(7, Math.floor(level * 7))], 0.3 + 0.65 * level);
  });
}

/** PenSpinner: the sweep at writing pace. */
function drawPen(t: number): Drawn {
  return drawRadarGrid(t, 1.4, 0.25);
}

/** ScatterSpinner: the sweep with scattered phase. */
function drawScatter(t: number): Drawn {
  return drawRadarGrid(t, 1.1, 0.75);
}

/** RadarSpinner: the original radar sweep. */
function drawRadar(t: number): Drawn {
  return drawRadarGrid(t, 1.3);
}

/** DownloadSpinner: the radar sweep with a fixed base. */
function drawDownload(t: number): Drawn {
  return drawRadarGrid(t, 1.0);
}

/** CheckSpinner: the radar sweep for planning and scheduling tools. */
function drawCheck(t: number): Drawn {
  return drawRadarGrid(t, 1.1);
}

/** NodesSpinner: the sweep, faster, for node work. */
function drawNodes(t: number): Drawn {
  return drawRadarGrid(t, 1.0);
}

/** TodoRingSpinner: a full radar loop with trail. */
function drawTodo(t: number): Drawn {
  return drawRadarGrid(t, 0.8);
}

/** MemorySpinner: the sweep at a slower memory pace. */
function drawMemory(t: number): Drawn {
  return drawRadarGrid(t, 1.5);
}

/** CompactionSpinner: the fastest radar loop. */
function drawCompaction(t: number): Drawn {
  return drawRadarGrid(t, 0.7);
}

/** MermaidSpinner (workflow): the sweep at diagram pace. */
function drawMermaid(t: number): Drawn {
  return drawRadarGrid(t, 1.2);
}

/** Neural constellation: the sweep at thinking pace. */
function drawNeural(t: number): Drawn {
  return drawRadarGrid(t, 1.4);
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
