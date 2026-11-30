/**
 * Cortex tool spinners, ported from Cortex Desktop (src/ui/spinner.py and the
 * design reference src/ui/html/ai_chat/spinner_demo.html).
 *
 * Two sizes share one set of names and colours:
 * - compact (this file): a 4×4 dot grid drawn with two braille characters for
 *   one-line spots like running tool lines. Each dot carries a brightness, and
 *   each character is tinted by its brightest dot, so heads glow and tails fade.
 * - large (spinner-draw.ts): the demo's canvas drawings rendered as true-colour
 *   pixels, for places with a few rows to spare.
 *
 * Speeds are desktop's, in seconds. Pure module: React only samples frames.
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

/**
 * Each spinner's colour from the design demo. memory, compaction and mermaid
 * are not in the demo and use desktop's tokens (tool_write / tool_read).
 */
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

/** Frame interval for the terminal. Desktop runs at ~60 fps; 12.5 fps reads smoothly here. */
export const SPINNER_INTERVAL_MS = 80;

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

/** Tools desktop has no spinner for fall back to the grid in the generic colour, like spinner_for. */
export function spinnerForTool(toolName: string): SpinnerStyle {
  const kind = TOOL_SPINNERS[toolName];
  return kind ? { kind, color: SPINNER_COLORS[kind] } : { kind: "grid", color: GENERIC_SPINNER_COLOR };
}

// ── Geometry ────────────────────────────────────────────────────────────────

const SIZE = 4;
const CENTER = 1.5;
/** Brightness 0..1 per dot, row-major. 0 means the dot is off. */
type Grid = number[];

interface Dot {
  x: number;
  y: number;
  /** Degrees clockwise from straight up. */
  angle: number;
  dist: number;
}

const DOTS: Dot[] = [];
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const dx = x - CENTER;
    const dy = y - CENTER;
    DOTS.push({ x, y, angle: deg(Math.atan2(dx, -dy)), dist: Math.hypot(dx, dy) });
  }
}
/** The 12 outer dots, clockwise from the top. */
const RING = DOTS.filter((d) => d.dist > 1).sort((a, b) => a.angle - b.angle);
const CORNERS = new Set([0, 3, 12, 15]);

function deg(rad: number): number {
  return ((((rad * 180) / Math.PI) % 360) + 360) % 360;
}

function wrap01(v: number): number {
  return ((v % 1) + 1) % 1;
}

/** How far `angle` trails behind `head`, clockwise, in degrees. */
function behind(head: number, angle: number): number {
  return (((head - angle) % 360) + 360) % 360;
}

function sineEase(v: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * v);
}

function triangle(v: number): number {
  return v < 0.5 ? v * 2 : (1 - v) * 2;
}

function empty(): Grid {
  return new Array(SIZE * SIZE).fill(0);
}

function set(grid: Grid, x: number, y: number, alpha = 1): void {
  const rx = Math.round(x);
  const ry = Math.round(y);
  if (rx >= 0 && rx < SIZE && ry >= 0 && ry < SIZE) {
    const i = ry * SIZE + rx;
    grid[i] = Math.max(grid[i], alpha);
  }
}

function ringDot(angle: number): Dot {
  let best = RING[0];
  let bestGap = 360;
  for (const d of RING) {
    const gap = Math.min(behind(angle, d.angle), behind(d.angle, angle));
    if (gap < bestGap) {
      bestGap = gap;
      best = d;
    }
  }
  return best;
}

function lightRing(grid: Grid, angle: number, alpha = 1): void {
  const d = ringDot(angle);
  set(grid, d.x, d.y, alpha);
}

function polar(grid: Grid, angle: number, radius: number, alpha = 1): void {
  const r = (angle * Math.PI) / 180;
  set(grid, CENTER + radius * Math.sin(r), CENTER - radius * Math.cos(r), alpha);
}

/** Deterministic per-cell timing for the grid spinner (desktop uses random.uniform once). */
const GRID_CELLS = DOTS.map((d, i) => {
  const seed = Math.sin((i + 1) * 12.9898) * 43758.5453;
  const seed2 = Math.sin((i + 1) * 78.233) * 12345.678;
  return { delay: seed - Math.floor(seed), dur: 0.8 + (seed2 - Math.floor(seed2)) * 0.8, inner: d.dist < 1 };
});

// ── Spinners (t in seconds; speeds and alphas from desktop) ─────────────────

const SPINNERS: Record<SpinnerKind, (t: number) => Grid> = {
  /** ArcSpinner: a bright head at 300°/s with a ghost tail fading behind it. */
  arc(t) {
    const g = empty();
    const head = (t * 300) % 360;
    for (const d of RING) {
      const lag = behind(head, d.angle);
      if (lag < 210) set(g, d.x, d.y, 1 - (lag / 210) * 0.8);
    }
    return g;
  },

  /** DotsSpinner: three dots 120° apart at 1.4 turns/s, the leader brightest. */
  dots(t) {
    const g = empty();
    const cycle = wrap01(t * 1.4);
    for (let i = 0; i < 3; i++) lightRing(g, wrap01(cycle - i / 3) * 360 + 90, 0.35 + 0.65 * (1 - i / 3));
    return g;
  },

  /** PulseRing: two staggered rings expanding and fading. */
  pulse(t) {
    const g = empty();
    for (let i = 0; i < 2; i++) {
      const phase = wrap01(t * 0.85 + i * 0.5);
      const radius = sineEase(phase) * 2.4;
      DOTS.forEach((d, idx) => {
        if (Math.abs(d.dist - radius) < 0.3) g[idx] = Math.max(g[idx], 0.85 * (1 - phase));
      });
    }
    return g;
  },

  /** BarsSpinner: bars rising and falling on offset sine phases, taller = brighter. */
  bars(t) {
    const g = empty();
    for (let x = 0; x < SIZE; x++) {
      const raw = 0.5 + 0.5 * Math.sin(t * 5.5 + (x / SIZE) * Math.PI * 2);
      const height = 1 + Math.round(raw * 3);
      for (let y = SIZE - height; y < SIZE; y++) set(g, x, y, 0.45 + 0.55 * raw);
    }
    return g;
  },

  /** OrbitSpinner: two dots orbiting in opposite directions (±2.2 rad/s), each with a tail. */
  orbit(t) {
    const g = empty();
    for (const direction of [1, -1]) {
      const head = t * 2.2 * direction;
      lightRing(g, deg(head - direction * 0.44) + 90, 0.35);
      lightRing(g, deg(head) + 90, 0.92);
    }
    return g;
  },

  /** GridSpinner: 4×4 grid without corners; inner cells pulse brighter than outer ones. */
  grid(t) {
    const g = empty();
    GRID_CELLS.forEach((cell, idx) => {
      if (CORNERS.has(idx)) return;
      const level = triangle(wrap01((t - cell.delay) / cell.dur));
      if (level <= (cell.inner ? 0.35 : 0.6)) return;
      g[idx] = cell.inner ? 0.28 + 0.72 * level : 0.12 + 0.33 * level;
    });
    return g;
  },

  /** StackSpinner: lines appear one by one, left to right, brightening as they fill. */
  stack(t) {
    const g = empty();
    const cycle = wrap01(t * 0.9);
    const fill = Math.min(1, cycle / 0.8) * SIZE;
    for (let y = 0; y < SIZE; y++) {
      const row = Math.min(1, Math.max(0, fill - y));
      for (let x = 0; x < Math.round(row * SIZE); x++) set(g, x, y, 0.3 + 0.65 * row);
    }
    return g;
  },

  /** PenSpinner: a nib sweeping left to right with a fading wavy ink trail. */
  pen(t) {
    const g = empty();
    for (let j = 2; j >= 0; j--) {
      const p = wrap01(t * 0.75 - j * 0.07);
      set(g, p * (SIZE - 1), CENTER + 1.4 * Math.sin(p * Math.PI * 4), 1 - j * 0.3);
    }
    return g;
  },

  /** ScatterSpinner: six particles fly outward from the centre, then snap back. */
  scatter(t) {
    const g = empty();
    const cycle = wrap01(t * 0.9);
    for (let i = 0; i < 6; i++) {
      const angle = i * 60 + t * 25;
      const phase = wrap01(cycle + angle / 720);
      const out = phase < 0.7 ? sineEase(phase / 0.7) : 1 - (phase - 0.7) / 0.3;
      polar(g, angle, 0.4 + out * 1.8, 0.2 + 0.75 * out);
    }
    return g;
  },

  /** RadarSpinner: a sweep line rotating at 220°/s with a fading trail. */
  radar(t) {
    const g = empty();
    const angle = (t * 220) % 360;
    polar(g, angle, 0.7, 0.9);
    for (const d of RING) {
      const lag = behind(angle, d.angle);
      if (lag < 75) set(g, d.x, d.y, 0.9 - (lag / 75) * 0.7);
    }
    return g;
  },

  /** DownloadSpinner: a chevron descends, the baseline flashes as it lands. */
  download(t) {
    const g = empty();
    const ease = sineEase(wrap01(t * 0.85));
    const y = ease * 2;
    const alpha = 0.3 + 0.65 * (1 - Math.abs(ease - 0.5) * 2);
    set(g, 0, y, alpha);
    set(g, 3, y, alpha);
    set(g, 1, y + 1, alpha);
    set(g, 2, y + 1, alpha);
    if (ease > 0.75) for (let x = 0; x < SIZE; x++) set(g, x, 3, 0.6);
    return g;
  },

  /** CheckSpinner: rows fill left to right one at a time, like a checklist. */
  check(t) {
    const g = empty();
    const cycle = wrap01(t * 0.7) * SIZE;
    const active = Math.floor(cycle);
    for (let y = 0; y < SIZE; y++) {
      set(g, 0, y, 0.3);
      const filled = y < active ? SIZE : y === active ? Math.round((cycle - active) * SIZE) : 0;
      for (let x = 0; x < filled; x++) set(g, x, y, y === active ? 0.9 : 0.55);
    }
    return g;
  },

  /** NodesSpinner: three nodes in a slowly turning triangle; a pulse runs A→B→C. */
  nodes(t) {
    const g = empty();
    const base = deg(t * 0.4);
    const nodes = [0, 120, 240].map((a) => {
      const r = ((base + a) * Math.PI) / 180;
      return { x: CENTER + 1.6 * Math.sin(r), y: CENTER - 1.6 * Math.cos(r) };
    });
    for (const n of nodes) set(g, n.x, n.y, 0.55);
    const edgeCycle = wrap01(t * 1.1) * 3;
    const from = nodes[Math.floor(edgeCycle) % 3];
    const to = nodes[(Math.floor(edgeCycle) + 1) % 3];
    const p = edgeCycle % 1;
    set(g, from.x, from.y, 0.9);
    set(g, from.x + (to.x - from.x) * p, from.y + (to.y - from.y) * p, 1);
    return g;
  },

  /** TodoRingSpinner: a bright arc making full turns at 320°/s with a fading tail. */
  todo(t) {
    const g = empty();
    const head = (t * 320) % 360;
    for (const d of RING) {
      const lag = behind(head, d.angle);
      if (lag < 150) set(g, d.x, d.y, 1 - (lag / 150) * 0.8);
    }
    return g;
  },

  /** MemorySpinner: three data blocks slide right and back, flashing full at their peak. */
  memory(t) {
    const g = empty();
    for (let i = 0; i < 3; i++) {
      const wave = Math.sin(wrap01(t * 2.5 + i * 0.33) * Math.PI);
      const brightness = 0.3 + 0.7 * wave;
      if (brightness > 0.8) {
        for (let x = 0; x < SIZE; x++) set(g, x, i, brightness);
      } else {
        const slide = Math.round(wave * 2);
        set(g, slide, i, brightness);
        set(g, slide + 1, i, brightness);
      }
    }
    return g;
  },

  /** CompactionSpinner: rings compress inward and spring back; the centre flashes at the peak. */
  compaction(t) {
    const g = empty();
    for (let i = 0; i < 4; i += 2) {
      const phase = wrap01(t * 1.8 + i * 0.25);
      const maxR = 2.2 * (0.9 - i * 0.12);
      const minR = maxR * 0.25;
      const compress = phase < 0.7;
      const k = compress ? phase / 0.7 : (phase - 0.7) / 0.3;
      const r = compress ? maxR - (maxR - minR) * k : minR + (maxR - minR) * k;
      const alpha = compress ? 0.25 + 0.45 * k : 0.7 - 0.45 * k;
      DOTS.forEach((d, idx) => {
        if (Math.abs(d.dist - r) < 0.35) g[idx] = Math.max(g[idx], alpha);
      });
    }
    const flash = Math.sin(wrap01(t * 1.8) * Math.PI * 2) ** 8;
    if (flash > 0.1) {
      DOTS.forEach((d, idx) => {
        if (d.dist < 1) g[idx] = Math.max(g[idx], 0.4 + 0.6 * flash);
      });
    }
    return g;
  },

  /** MermaidSpinner: four diamond nodes breathing in sequence, lines glowing between. */
  mermaid(t) {
    const g = empty();
    const angle = (t * 375) % 360;
    const nodes: [number, number][][] = [
      [
        [1, 0],
        [2, 0],
      ],
      [
        [3, 1],
        [3, 2],
      ],
      [
        [1, 3],
        [2, 3],
      ],
      [
        [0, 1],
        [0, 2],
      ],
    ];
    nodes.forEach((dots, i) => {
      const pulse = 0.4 + 0.6 * Math.abs(Math.sin(((angle + i * 90) * Math.PI) / 180));
      if (pulse > 0.55) for (const [x, y] of dots) set(g, x, y, 0.35 + 0.65 * pulse);
    });
    const lead = Math.floor(angle / 90) % 4;
    const inner: [number, number][] = [
      [1, 1],
      [2, 1],
      [2, 2],
      [1, 2],
    ];
    set(g, inner[lead][0], inner[lead][1], 0.5);
    return g;
  },

  /** NeuralSpinner: a pulsing query dot; the closest orbiting vectors light up. */
  neural(t) {
    const g = empty();
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.8 * Math.PI);
    if (pulse > 0.3) {
      set(g, 1, 1, 0.55 + 0.4 * pulse);
      set(g, 2, 2, 0.55 + 0.4 * pulse);
    }
    const offset = Math.floor(wrap01(t * 0.6) * 6);
    for (let k = 0; k < 3; k++) {
      const i = (offset + k) % 6;
      lightRing(g, i * 60 + deg(t * (1.6 + 0.15 * i)), 0.85);
    }
    return g;
  },
};

// ── Rendering ───────────────────────────────────────────────────────────────

/** Braille dot bit for (column within the cell, row). */
const BRAILLE_BITS = [
  [0x01, 0x02, 0x04, 0x40],
  [0x08, 0x10, 0x20, 0x80],
];

/** Dots dimmer than this are left off; they would be invisible as braille anyway. */
const DOT_THRESHOLD = 0.05;

export interface SpinnerCell {
  char: string;
  /** Brightness of the cell's brightest dot, 0..1. */
  alpha: number;
}

/** Two braille characters for a 4×4 brightness grid. */
export function gridToCells(grid: Grid): SpinnerCell[] {
  const cells: SpinnerCell[] = [];
  for (let cell = 0; cell < SIZE / 2; cell++) {
    let bits = 0;
    let alpha = 0;
    for (let col = 0; col < 2; col++) {
      for (let y = 0; y < SIZE; y++) {
        const a = grid[y * SIZE + cell * 2 + col] ?? 0;
        if (a > DOT_THRESHOLD) {
          bits |= BRAILLE_BITS[col][y];
          alpha = Math.max(alpha, a);
        }
      }
    }
    cells.push({ char: String.fromCharCode(0x2800 + bits), alpha });
  }
  return cells;
}

/** The two cells (character + brightness) of `kind` at `t` seconds. */
export function spinnerCells(kind: SpinnerKind, t: number): SpinnerCell[] {
  return gridToCells(SPINNERS[kind](t));
}

/** The two-character frame of `kind` at `t` seconds. */
export function spinnerFrame(kind: SpinnerKind, t: number): string {
  return spinnerCells(kind, t)
    .map((c) => c.char)
    .join("");
}

// ── Colour ──────────────────────────────────────────────────────────────────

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
