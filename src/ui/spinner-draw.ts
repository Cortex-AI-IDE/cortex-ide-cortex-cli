/**
 * Large Cortex spinners: line-for-line ports of the `draw*` functions in
 * Cortex Desktop's src/ui/html/ai_chat/spinner_demo.html (memory, compaction
 * and mermaid, which the demo lacks, come from src/ui/spinner.py). Each draws
 * one frame onto an AlphaCanvas in the demo's 40-unit space. `t` is in seconds,
 * matching desktop's timers.
 */

import { AlphaCanvas, UNITS } from "./spinner-canvas.js";
import { blendColor, type SpinnerKind } from "./spinners.js";

const S = UNITS;
const RAD = Math.PI / 180;

function sm(v: number): number {
  const c = Math.max(0, Math.min(1, v));
  return c * c * (3 - 2 * c);
}
function se(v: number): number {
  return 0.5 - 0.5 * Math.cos(Math.PI * v);
}
function tri(v: number): number {
  return 1 - Math.abs(2 * (((v % 1) + 1) % 1) - 1);
}
function frac(v: number): number {
  return ((v % 1) + 1) % 1;
}

/** Desktop picks these with Math.random() once per spinner; fixed here so frames are reproducible. */
const GRID_SQUARES = Array.from({ length: 16 }, (_, i) => {
  const r1 = frac(Math.sin((i + 1) * 12.9898) * 43758.5453);
  const r2 = frac(Math.sin((i + 1) * 78.233) * 12345.678);
  return {
    col: i % 4,
    row: Math.floor(i / 4),
    delay: r1 * 1.5,
    dur: 0.9 + r2 * 0.9,
    outer: [1, 2, 4, 7, 8, 11, 13, 14].includes(i),
    corner: [0, 3, 12, 15].includes(i),
  };
});

/** Opacity of each of the grid spinner's 16 squares at `t` (corners stay 0). */
function gridAlphas(t: number): number[] {
  return GRID_SQUARES.map((cell) => {
    if (cell.corner) return 0;
    const eased = sm(tri((t - cell.delay) / cell.dur));
    const [lo, hi] = cell.outer ? [0.12, 0.45] : [0.28, 1.0];
    return lo + (hi - lo) * eased;
  });
}

type Draw = (c: AlphaCanvas, t: number) => void;

export const LARGE_SPINNERS: Record<SpinnerKind, Draw> = {
  // ArcSpinner (read): sweeping arc with ghost tail. Follows spinner.py's Qt
  // drawArc (short clockwise spans); the demo's canvas translation sweeps the
  // long way round and draws near-full rings instead.
  arc(c, t) {
    const margin = S * 0.14;
    const r = (S - 2 * margin) / 2;
    const angleDeg = (t * 300) % 360;
    const start = (angleDeg - 180) * RAD;
    for (const { span, a, w } of [
      { span: 200, a: 0.1, w: 1.2 },
      { span: 120, a: 0.2, w: 1.5 },
      { span: 60, a: 0.4, w: 1.8 },
    ]) {
      c.strokeArc(S / 2, S / 2, r, start, start + span * RAD, false, w, a);
    }
    c.strokeArc(S / 2, S / 2, r, start, start + 30 * RAD, false, 2.0, 0.95);
  },

  // StackSpinner (list_dir): lines sweeping in from the left
  stack(c, t) {
    const n = 4;
    const rh = S * 0.13;
    const gap = (S * 0.82 - n * rh) / (n - 1);
    const y0 = S * 0.09;
    const cycleT = frac(t * 0.9);
    const maxW = S * 0.72;
    for (let i = 0; i < n; i++) {
      const rowStart = i / (n + 1);
      const rowEnd = (i + 1.4) / (n + 1);
      const progress = sm((cycleT - rowStart) / (rowEnd - rowStart));
      c.fillRoundRect(S * 0.14, y0 + i * (rh + gap), maxW * progress, rh, rh * 0.4, 0.3 + 0.65 * sm(progress));
    }
  },

  // OrbitSpinner (edit): two dots counter-orbiting with comet tails
  orbit(c, t) {
    const r = S * 0.36;
    const dotR = Math.max(1.8, S * 0.12);
    const spd = t * 2.2;
    c.strokeCircle(S / 2, S / 2, r, 1.0, 0.1);
    for (const dir of [1, -1]) {
      const angle = spd * dir;
      for (let j = 4; j >= 1; j--) {
        const ta = angle - dir * j * 0.22;
        c.fillCircle(S / 2 + r * Math.cos(ta), S / 2 + r * Math.sin(ta), dotR * (0.5 + 0.12 * (4 - j)), 0.08 * (5 - j));
      }
      c.fillCircle(S / 2 + r * Math.cos(angle), S / 2 + r * Math.sin(angle), dotR, 0.92);
    }
  },

  // PenSpinner (write): pen nib with ink trail
  pen(c, t) {
    const ease = se(frac(t * 0.75));
    const px = S * 0.15 + S * 0.7 * ease;
    const py = S * 0.72;
    for (let j = 10; j >= 1; j--) {
      const tp = frac(t * 0.75 - j * 0.03);
      const tx = S * 0.15 + S * 0.7 * se(tp);
      const ty = S * 0.72 + S * 0.06 * Math.sin(tp * Math.PI * 3);
      c.fillCircle(tx, ty, Math.max(0.7, S * 0.045 * (j / 10)), 0.08 + 0.35 * (j / 10));
    }
    const nib = S * 0.13;
    c.fillTriangle([px, py + nib * 0.7], [px - nib, py - nib * 0.5], [px + nib, py - nib * 0.5], 0.92);
    c.fillCircle(px, py + nib * 0.7, S * 0.04, 1.0);
  },

  // BarsSpinner (grep): five equaliser bars on smooth sines
  bars(c, t) {
    const phases = [0.0, 0.28, 0.56, 0.84, 1.12];
    const n = 5;
    const bw = S * 0.11;
    const gap = (S - n * bw) / (n + 1);
    const maxH = S * 0.72;
    const minH = S * 0.18;
    for (let i = 0; i < n; i++) {
      const raw = 0.5 + 0.5 * Math.sin(t * 5.5 + phases[i] * Math.PI * 2);
      const h = minH + (maxH - minH) * sm(raw);
      c.fillRoundRect(gap + i * (bw + gap), (S - h) / 2, bw, h, bw * 0.45, 0.45 + 0.55 * ((h - minH) / (maxH - minH)));
    }
  },

  // ScatterSpinner (glob): six particles scatter, then contract
  scatter(c, t) {
    const maxR = S * 0.4;
    const dotR = Math.max(1.2, S * 0.09);
    const cycle = frac(t * 0.9);
    for (const deg of [0, 60, 120, 180, 240, 300]) {
      const phase = frac(cycle + deg / 720);
      const k = phase < 0.5 ? sm(phase * 2) : 1 - sm((phase - 0.5) * 2);
      const rad = (deg + t * 25) * RAD;
      c.fillCircle(S / 2 + maxR * k * Math.cos(rad), S / 2 + maxR * k * Math.sin(rad), dotR, 0.2 + 0.75 * k);
    }
  },

  // RadarSpinner (search): sweep with an 8-line ghost trail and a centre dot
  radar(c, t) {
    const R = S / 2 - 1.5;
    c.strokeCircle(S / 2, S / 2, R, 1.0, 0.18);
    const angle = (t * 220) % 360;
    for (let j = 8; j >= 1; j--) {
      const ta = (angle - j * 7) * RAD;
      c.strokeLine(
        S / 2,
        S / 2,
        S / 2 + R * Math.cos(ta),
        S / 2 + R * Math.sin(ta),
        Math.max(0.8, 1.5 * (1 - j / 8)),
        0.05 + 0.35 * (1 - j / 8),
      );
    }
    const rad = angle * RAD;
    c.strokeLine(S / 2, S / 2, S / 2 + R * Math.cos(rad), S / 2 + R * Math.sin(rad), 1.5, 0.9);
    c.fillCircle(S / 2, S / 2, S * 0.07, 0.8);
  },

  // DotsSpinner (terminal): three chasing dots with a size pulse
  dots(c, t) {
    const r = S * 0.33;
    const baseDot = Math.max(1.5, S * 0.11);
    const cycle = frac(t * 1.4);
    for (let i = 0; i < 3; i++) {
      const offset = i / 3;
      const phase = frac(cycle - offset + 1);
      const angle = 2 * Math.PI * (cycle - offset);
      c.fillCircle(
        S / 2 + r * Math.cos(angle),
        S / 2 + r * Math.sin(angle),
        baseDot * (0.6 + 0.5 * sm(1 - phase)),
        0.35 + 0.65 * (1 - phase),
      );
    }
  },

  // PulseRing (web_search): two expanding rings and a centre dot
  pulse(c, t) {
    const maxR = S * 0.44;
    for (const offset of [0, 0.5]) {
      const phase = frac(t * 0.85 + offset);
      c.strokeCircle(S / 2, S / 2, maxR * se(phase), Math.max(1.0, 2.5 * (1 - phase)), 0.85 * (1 - phase));
    }
    c.fillCircle(S / 2, S / 2, S * 0.09, 0.7);
  },

  // DownloadSpinner (web_fetch): chevron arrow, stem, and a baseline pulse on landing
  download(c, t) {
    const ease = se(frac(t * 0.85));
    const y = S * 0.18 + S * 0.52 * ease;
    const alpha = 0.3 + 0.65 * sm(1 - Math.abs(ease - 0.5) * 2);
    c.strokeLine(S * 0.5, S * 0.12, S * 0.5, y - S * 0.02, Math.max(1.2, S * 0.09), alpha * 0.8);
    const hw = S * 0.22;
    const w = Math.max(1.2, S * 0.1);
    c.strokeLine(S * 0.5 - hw, y - S * 0.14, S * 0.5, y, w, alpha);
    c.strokeLine(S * 0.5 + hw, y - S * 0.14, S * 0.5, y, w, alpha);
    const landAlpha = Math.max(0, (ease - 0.6) / 0.4) * 0.6;
    if (landAlpha > 0.01) {
      const expand = S * 0.25 * sm((ease - 0.6) / 0.4);
      c.strokeLine(S * 0.5 - expand, S * 0.82, S * 0.5 + expand, S * 0.82, Math.max(1.0, S * 0.07), landAlpha);
    }
  },

  // GridSpinner (thought / fallback): 4×4 breathing grid without corners
  grid(c, t) {
    const unit = S / 4;
    const pad = unit * 0.18;
    const sq = unit - 2 * pad;
    const alphas = gridAlphas(t);
    for (const cell of GRID_SQUARES) {
      if (cell.corner) continue;
      c.fillRoundRect(cell.col * unit + pad, cell.row * unit + pad, sq, sq, 1.5, alphas[cell.row * 4 + cell.col]);
    }
  },

  // CheckSpinner (task): rows filling left to right
  check(c, t) {
    const n = 3;
    const rh = S * 0.12;
    const gap = (S * 0.78 - n * rh) / (n - 1);
    const x0 = S * 0.11;
    const maxW = S * 0.78;
    const cycle = frac(t * 0.7);
    const active = Math.floor(cycle * n);
    const rowPhase = (cycle * n) % 1;
    for (let i = 0; i < n; i++) {
      const y = S * 0.11 + i * (rh + gap);
      if (i < active) {
        c.fillRoundRect(x0, y, maxW, rh, rh * 0.4, 0.55);
      } else if (i === active) {
        const w = maxW * sm(rowPhase);
        c.fillRoundRect(x0, y, w, rh, rh * 0.4, 0.9);
        c.fillRoundRect(x0 + w, y, maxW - w, rh, rh * 0.4, 0.12);
      } else {
        c.fillRoundRect(x0, y, maxW, rh, rh * 0.4, 0.12);
      }
    }
  },

  // TodoRingSpinner (todo): full spinning ring with a trailing tail and a lead dot
  todo(c, t) {
    const radius = (S - 2 * S * 0.1) / 2;
    const ringW = Math.max(1.5, S * 0.12);
    c.strokeCircle(S / 2, S / 2, radius, ringW, 0.12);
    const angle = (t * 320) % 360;
    const startRad = (-angle + 90) * RAD;
    for (const { span, a, m } of [
      { span: 280, a: 0.06, m: 0.6 },
      { span: 200, a: 0.12, m: 0.75 },
      { span: 130, a: 0.22, m: 0.9 },
      { span: 70, a: 0.45, m: 1.0 },
    ]) {
      c.strokeArc(S / 2, S / 2, radius, startRad, startRad - span * RAD, true, ringW * m, a);
    }
    c.strokeArc(S / 2, S / 2, radius, startRad, startRad - 45 * RAD, true, Math.max(2.0, S * 0.16), 0.92);
    const dotR = Math.max(1.2, S * 0.09);
    const dotX = S / 2 + radius * Math.cos(startRad);
    const dotY = S / 2 + radius * Math.sin(startRad);
    c.fillCircle(dotX, dotY, dotR, 1.0);
    c.fillCircle(dotX, dotY, dotR * 2, 0.15);
  },

  // NodesSpinner (team): triangle of nodes, edges pulsing in turn, slow rotation
  nodes(c, t) {
    const R = S * 0.3;
    const nodeR = Math.max(1.8, S * 0.12);
    const base = t * 0.4;
    const pts = [90, 210, 330].map((a) => ({
      x: S / 2 + R * Math.cos(base + a * RAD),
      y: S / 2 + R * Math.sin(base + a * RAD),
    }));
    const edgeCycle = frac(t * 1.1);
    const edges = [
      [0, 1],
      [1, 2],
      [2, 0],
    ];
    const activeEdge = Math.floor(edgeCycle * 3);
    const edgePhase = (edgeCycle * 3) % 1;
    edges.forEach(([a, b], ei) => {
      const pulse = sm(tri(edgePhase));
      const active = ei === activeEdge;
      c.strokeLine(
        pts[a].x,
        pts[a].y,
        pts[b].x,
        pts[b].y,
        active ? 1.0 + 1.0 * pulse : 0.8,
        active ? 0.2 + 0.75 * pulse : 0.15,
      );
    });
    pts.forEach((p, i) => {
      const alpha = i === edges[activeEdge][0] ? 0.9 : 0.35 + 0.2 * Math.sin(t * 2 - i);
      c.fillCircle(p.x, p.y, nodeR, alpha);
    });
  },

  // NeuralSpinner (semantic search): orbiting vectors, the closest three linked to the query
  neural(c, t) {
    const N = 6;
    const radii = [0.22, 0.28, 0.34, 0.4, 0.46, 0.52];
    const speeds = [1.6, 1.75, 1.9, 2.05, 2.2, 2.35];
    const pulse = 0.5 + 0.5 * Math.sin(t * 2.8 * Math.PI);
    const centreR = S * (0.07 + 0.04 * pulse);
    c.fillCircle(S / 2, S / 2, centreR, 0.55 + 0.4 * pulse);
    c.fillCircle(S / 2, S / 2, centreR * (1.8 + 0.5 * pulse), 0.08 + 0.06 * pulse);
    const dots = radii.map((radius, i) => {
      const angle = i * 60 * RAD + t * speeds[i];
      return { x: S / 2 + S * radius * Math.cos(angle), y: S / 2 + S * radius * Math.sin(angle), i };
    });
    const offset = Math.floor(frac(t * 0.6) * N) % N;
    const active = new Set([offset, (offset + 1) % N, (offset + 2) % N]);
    for (const radius of radii) c.strokeCircle(S / 2, S / 2, S * radius, 0.5, 0.06);
    for (const d of dots) {
      if (!active.has(d.i)) continue;
      c.strokeLine(S / 2, S / 2, d.x, d.y, Math.max(0.6, S * 0.04), 0.15 + 0.25 * (0.5 + 0.5 * Math.sin(t * 4 + d.i)));
    }
    for (const d of dots) {
      const on = active.has(d.i);
      c.fillCircle(
        d.x,
        d.y,
        on ? Math.max(1.4, S * 0.1) : Math.max(1.0, S * 0.065),
        on ? 0.8 + 0.15 * Math.sin(t * 3 + d.i) : 0.2 + 0.1 * Math.sin(t * 1.5 + d.i),
      );
    }
  },

  // MemorySpinner (spinner.py): three data blocks slide right and back, flashing at the peak
  memory(c, t) {
    const barW = S * 0.22;
    const barH = Math.max(2.0, S * 0.14);
    const gap = S * 0.06;
    const startX = (S - (3 * barW + 2 * gap)) / 2;
    for (let i = 0; i < 3; i++) {
      const wave = Math.sin(frac(t * 2.5 + i * 0.33) * Math.PI);
      const x = startX + i * (barW + gap) + wave * S * 0.18;
      const brightness = 0.3 + 0.7 * wave;
      c.fillRoundRect(x, S / 2 - barH / 2, barW, barH, barH / 2, brightness);
      if (brightness > 0.8) c.fillCircle(x + barW / 2, S / 2, barH * 1.5, 0.15);
    }
  },

  // CompactionSpinner (spinner.py): rings compress inward and spring back; centre flashes
  compaction(c, t) {
    for (let i = 0; i < 4; i++) {
      const phase = frac(t * 1.8 + i * 0.25);
      const maxR = (S / 2) * (0.9 - i * 0.12);
      const minR = maxR * 0.25;
      let r: number;
      let alpha: number;
      if (phase < 0.7) {
        const k = phase / 0.7;
        r = maxR - (maxR - minR) * k;
        alpha = 0.25 + 0.45 * k;
      } else {
        const k = (phase - 0.7) / 0.3;
        r = minR + (maxR - minR) * k;
        alpha = 0.7 - 0.45 * k;
      }
      c.strokeCircle(S / 2, S / 2, r, Math.max(1.5, S * 0.1), alpha);
    }
    const flash = Math.max(0, Math.sin(frac(t * 1.8) * Math.PI * 2) ** 8);
    if (flash > 0.1) c.fillCircle(S / 2, S / 2, S * 0.06 + S * 0.04 * flash, flash * 0.6);
  },

  // MermaidSpinner (spinner.py): four diamond nodes breathing out of phase
  mermaid(c, t) {
    const orbitR = S * 0.38 * 0.65;
    const angle = (t * 375) % 360;
    for (let i = 0; i < 4; i++) {
      const a1 = i * 90 * RAD;
      const a2 = (i + 1) * 90 * RAD;
      c.strokeLine(
        S / 2 + orbitR * Math.cos(a1),
        S / 2 + orbitR * Math.sin(a1),
        S / 2 + orbitR * Math.cos(a2),
        S / 2 + orbitR * Math.sin(a2),
        0.8,
        0.12,
      );
    }
    for (let i = 0; i < 4; i++) {
      const pulse = 0.4 + 0.6 * Math.abs(Math.sin((angle + i * 90) * RAD));
      const nx = S / 2 + orbitR * Math.cos(i * 90 * RAD);
      const ny = S / 2 + orbitR * Math.sin(i * 90 * RAD);
      const nr = S * 0.12 * (0.7 + 0.3 * pulse);
      const alpha = 0.35 + 0.65 * pulse;
      c.fillTriangle([nx, ny - nr], [nx + nr * 0.8, ny], [nx - nr * 0.8, ny], alpha);
      c.fillTriangle([nx, ny + nr], [nx + nr * 0.8, ny], [nx - nr * 0.8, ny], alpha);
    }
  },
};

/**
 * Draw `kind` at `t` onto a `width`×`height` pixel canvas. The grid spinner's
 * squares are only a pixel or two wide here, so instead of anti-aliasing them
 * into a blur it snaps each square to whole pixels with a one-pixel gap, on
 * the largest centred square divisible by 4.
 */
export function drawLargeSpinner(kind: SpinnerKind, t: number, width: number, height: number): AlphaCanvas {
  const canvas = new AlphaCanvas(width, height);
  if (kind !== "grid") {
    LARGE_SPINNERS[kind](canvas, t);
    return canvas;
  }
  const unit = Math.max(1, Math.floor(Math.min(width, height) / 4));
  const square = Math.max(1, unit - 1);
  const ox = Math.floor((width - (unit * 4 - (unit - square))) / 2);
  const oy = Math.floor((height - (unit * 4 - (unit - square))) / 2);
  gridAlphas(t).forEach((alpha, i) => {
    const x0 = ox + (i % 4) * unit;
    const y0 = oy + Math.floor(i / 4) * unit;
    for (let y = y0; y < y0 + square; y++) {
      for (let x = x0; x < x0 + square; x++) {
        if (x >= 0 && x < width && y >= 0 && y < height) canvas.data[y * width + x] = alpha;
      }
    }
  });
  return canvas;
}

export interface PixelCell {
  /** "▀" (top pixel = fg, bottom pixel = bg) or " " when both pixels are empty. */
  char: string;
  fg?: string;
  bg?: string;
}

/** Below this coverage a pixel is treated as empty, so the cell keeps the terminal's own background. */
const EMPTY_PIXEL = 0.02;

/**
 * Render `kind` as `rows` text rows of `cols` cells. Each cell is two square
 * pixels stacked with "▀", both blended with real alpha onto `background`.
 */
export function largeSpinnerRows(
  kind: SpinnerKind,
  t: number,
  cols: number,
  rows: number,
  color: string,
  background: string,
): PixelCell[][] {
  const canvas = drawLargeSpinner(kind, t, cols, rows * 2);
  const out: PixelCell[][] = [];
  for (let row = 0; row < rows; row++) {
    const line: PixelCell[] = [];
    for (let x = 0; x < cols; x++) {
      const top = canvas.at(x, row * 2);
      const bottom = canvas.at(x, row * 2 + 1);
      if (top < EMPTY_PIXEL && bottom < EMPTY_PIXEL) {
        line.push({ char: " " });
      } else {
        line.push({ char: "▀", fg: blendColor(color, background, top), bg: blendColor(color, background, bottom) });
      }
    }
    out.push(line);
  }
  return out;
}
