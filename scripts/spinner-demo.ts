#!/usr/bin/env bun
/**
 * Terminal version of Cortex Desktop's spinner_demo.html: every Cortex
 * spinner animating side by side, large (true-colour pixels) and compact
 * (the one-line cells tool lines show), with the tools that use it.
 *
 *   bun run demo:spinners          # until Ctrl+C
 *   bun run demo:spinners -- 5     # for 5 seconds
 */
import { largeSpinnerRows } from "../src/ui/spinner-draw";
import {
  blendColor,
  SPINNER_COLORS,
  SPINNER_INTERVAL_MS,
  SPINNER_KINDS,
  type SpinnerKind,
  spinnerFrame,
  toolsForSpinner,
} from "../src/ui/spinners";

const ESC = "\x1b";
const BACKGROUND = "#000000";
const LARGE_COLS = 10;
const LARGE_ROWS = 5;
const CARD_W = 38;
const CARD_H = LARGE_ROWS + 2;

/** Desktop's class name for each spinner, as the demo labels them. */
const NAMES: Record<SpinnerKind, string> = {
  arc: "ArcSpinner",
  stack: "StackSpinner",
  orbit: "OrbitSpinner",
  pen: "PenSpinner",
  bars: "BarsSpinner",
  scatter: "ScatterSpinner",
  radar: "RadarSpinner",
  dots: "DotsSpinner",
  pulse: "PulseRing",
  download: "DownloadSpinner",
  grid: "GridSpinner",
  check: "CheckSpinner",
  todo: "TodoRingSpinner",
  nodes: "NodesSpinner",
  neural: "NeuralSpinner",
  memory: "MemorySpinner",
  compaction: "CompactionSpinner",
  mermaid: "MermaidSpinner",
};

/** What a spinner stands for beyond its tools (shown first). */
const PURPOSE: Partial<Record<SpinnerKind, string>> = {
  grid: "thinking",
  neural: "semantic search",
  memory: "saving memory",
  compaction: "compacting",
  mermaid: "diagrams",
};

function rgb(hex: string): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `${(n >> 16) & 255};${(n >> 8) & 255};${n & 255}`;
}
const fg = (hex: string) => `${ESC}[38;2;${rgb(hex)}m`;
const bg = (hex: string) => `${ESC}[48;2;${rgb(hex)}m`;
const RESET = `${ESC}[0m`;
const at = (row: number, col: number) => `${ESC}[${row};${col}H`;

function label(kind: SpinnerKind): string {
  const uses = [...(PURPOSE[kind] ? [PURPOSE[kind]] : []), ...toolsForSpinner(kind)];
  const text = uses.slice(0, 2).join(", ") + (uses.length > 2 ? ", …" : "");
  return text.length > CARD_W - 14 ? `${text.slice(0, CARD_W - 15)}…` : text;
}

function drawCard(kind: SpinnerKind, t: number, top: number, left: number): string {
  const color = SPINNER_COLORS[kind];
  let s = "";
  largeSpinnerRows(kind, t, LARGE_COLS, LARGE_ROWS, color, BACKGROUND).forEach((line, r) => {
    s += at(top + r, left);
    for (const cell of line) s += cell.fg ? `${fg(cell.fg)}${bg(cell.bg ?? BACKGROUND)}${cell.char}${RESET}` : " ";
  });
  const x = left + LARGE_COLS + 2;
  const compact = spinnerFrame(kind, t)
    .cells.map((c) => `${fg(blendColor(color, BACKGROUND, Math.max(0.35, c.alpha)))}${c.char}`)
    .join("");
  s += `${at(top + 1, x)}${fg(color)}${ESC}[1m${NAMES[kind]}${RESET}`;
  s += `${at(top + 2, x)}${fg("#8b949e")}${label(kind)}${RESET}`;
  s += `${at(top + 3, x)}${compact}${RESET} ${fg("#666666")}inline${RESET}`;
  return s;
}

function main() {
  const seconds = Number(process.argv[2]) || 0;
  const width = process.stdout.columns || 120;
  const cols = Math.max(1, Math.min(3, Math.floor((width - 2) / CARD_W)));
  const start = Date.now();

  const restore = () => {
    process.stdout.write(`${RESET}${ESC}[?25h${at(Math.ceil(SPINNER_KINDS.length / cols) * CARD_H + 4, 1)}`);
    process.exit(0);
  };
  process.on("SIGINT", restore);

  process.stdout.write(`${ESC}[2J${ESC}[?25l`);
  process.stdout.write(
    `${at(1, 3)}${ESC}[1mCortex spinners${RESET}  ${fg("#666666")}${SPINNER_KINDS.length} spinners · large = true-colour pixels · inline = tool lines · Ctrl+C to exit${RESET}`,
  );

  const frame = () => {
    const t = (Date.now() - start) / 1000;
    let s = "";
    SPINNER_KINDS.forEach((kind, i) => {
      s += drawCard(kind, t, 3 + Math.floor(i / cols) * CARD_H, 3 + (i % cols) * CARD_W);
    });
    process.stdout.write(s);
    if (seconds && t >= seconds) restore();
  };
  frame();
  setInterval(frame, SPINNER_INTERVAL_MS);
}

main();
