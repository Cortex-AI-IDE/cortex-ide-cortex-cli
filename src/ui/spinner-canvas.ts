/**
 * A tiny anti-aliased rasteriser for the large Cortex spinners.
 *
 * Every desktop spinner is drawn in a single colour with varying opacity, so
 * the canvas only stores coverage (0..1) per pixel and composites with
 * "source-over". Shapes are measured with signed distance functions, which
 * gives smooth edges at the very low resolutions a terminal allows.
 *
 * Coordinates are in the demo's units (a 40×40 canvas, `UNITS`) and scaled to
 * the pixel grid, so the drawing code can stay a line-for-line port of
 * Cortex Desktop's spinner_demo.html. Angles follow HTML canvas rules,
 * including how `anticlockwise` decides the swept arc.
 */

export const UNITS = 40;

const TAU = Math.PI * 2;

/** Shapes thinner than this (in pixels) are widened and dimmed instead of vanishing. */
const MIN_STROKE_PX = 0.9;
const MIN_RADIUS_PX = 0.6;

type Sdf = (x: number, y: number) => number;

export class AlphaCanvas {
  readonly data: Float32Array;
  private readonly scale: number;

  constructor(
    readonly width: number,
    readonly height: number,
  ) {
    this.data = new Float32Array(width * height);
    this.scale = Math.min(width, height) / UNITS;
  }

  at(x: number, y: number): number {
    return this.data[y * this.width + x] ?? 0;
  }

  fillCircle(cx: number, cy: number, r: number, alpha: number): void {
    const { size, dim } = this.minSize(r, MIN_RADIUS_PX);
    this.paint((x, y) => Math.hypot(x - cx, y - cy) - size, alpha * dim, cx, cy, size);
  }

  strokeCircle(cx: number, cy: number, r: number, width: number, alpha: number): void {
    const { size: half, dim } = this.minSize(width / 2, MIN_STROKE_PX / 2);
    this.paint((x, y) => Math.abs(Math.hypot(x - cx, y - cy) - r) - half, alpha * dim, cx, cy, r + half);
  }

  /** `ctx.arc(cx, cy, r, start, end, anticlockwise)` + `stroke()` with round caps. */
  strokeArc(
    cx: number,
    cy: number,
    r: number,
    start: number,
    end: number,
    anticlockwise: boolean,
    width: number,
    alpha: number,
  ): void {
    const raw = anticlockwise ? start - end : end - start;
    if (raw >= TAU) {
      this.strokeCircle(cx, cy, r, width, alpha);
      return;
    }
    const sweep = mod(raw, TAU);
    const { size: half, dim } = this.minSize(width / 2, MIN_STROKE_PX / 2);
    const endAngle = anticlockwise ? start - sweep : start + sweep;
    const capA = { x: cx + r * Math.cos(start), y: cy + r * Math.sin(start) };
    const capB = { x: cx + r * Math.cos(endAngle), y: cy + r * Math.sin(endAngle) };
    this.paint(
      (x, y) => {
        const theta = Math.atan2(y - cy, x - cx);
        const delta = anticlockwise ? mod(start - theta, TAU) : mod(theta - start, TAU);
        if (delta <= sweep) return Math.abs(Math.hypot(x - cx, y - cy) - r) - half;
        return Math.min(Math.hypot(x - capA.x, y - capA.y), Math.hypot(x - capB.x, y - capB.y)) - half;
      },
      alpha * dim,
      cx,
      cy,
      r + half,
    );
  }

  /** A line with round caps. */
  strokeLine(x1: number, y1: number, x2: number, y2: number, width: number, alpha: number): void {
    const { size: half, dim } = this.minSize(width / 2, MIN_STROKE_PX / 2);
    const dx = x2 - x1;
    const dy = y2 - y1;
    const len2 = dx * dx + dy * dy || 1;
    this.paint(
      (x, y) => {
        const t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len2));
        return Math.hypot(x - (x1 + t * dx), y - (y1 + t * dy)) - half;
      },
      alpha * dim,
      (x1 + x2) / 2,
      (y1 + y2) / 2,
      Math.hypot(dx, dy) / 2 + half,
    );
  }

  /** `ctx.roundRect(x, y, w, h, r)` + `fill()`. */
  fillRoundRect(x: number, y: number, w: number, h: number, r: number, alpha: number): void {
    if (w <= 0 || h <= 0) return;
    const hx = w / 2;
    const hy = h / 2;
    const cx = x + hx;
    const cy = y + hy;
    const rr = Math.min(r, hx, hy);
    // Very thin bars are widened like strokes so they stay visible.
    const { size: minHalf, dim } = this.minSize(Math.min(hx, hy), MIN_STROKE_PX / 2);
    const grow = minHalf - Math.min(hx, hy);
    this.paint(
      (px, py) => {
        const qx = Math.abs(px - cx) - (hx + grow) + rr;
        const qy = Math.abs(py - cy) - (hy + grow) + rr;
        return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - rr;
      },
      alpha * dim,
      cx,
      cy,
      Math.hypot(hx, hy) + grow,
    );
  }

  fillTriangle(a: [number, number], b: [number, number], c: [number, number], alpha: number): void {
    const pts = [a, b, c];
    const cx = (a[0] + b[0] + c[0]) / 3;
    const cy = (a[1] + b[1] + c[1]) / 3;
    const reach = Math.max(...pts.map(([px, py]) => Math.hypot(px - cx, py - cy)));
    this.paint((x, y) => triangleSdf(x, y, a, b, c), alpha, cx, cy, reach);
  }

  /** Widen shapes below `minPx` and dim them by the lost area, keeping their visual weight. */
  private minSize(size: number, minPx: number): { size: number; dim: number } {
    const px = size * this.scale;
    if (px >= minPx) return { size, dim: 1 };
    // sqrt keeps thin lines readable; a linear falloff made faint rings vanish.
    return { size: minPx / this.scale, dim: Math.max(0.2, Math.sqrt(px / minPx)) };
  }

  /** Composite `alpha` × coverage of the shape into every pixel near (cx, cy). */
  private paint(sdf: Sdf, alpha: number, cx: number, cy: number, reach: number): void {
    if (alpha <= 0) return;
    const s = this.scale;
    const x0 = Math.max(0, Math.floor((cx - reach) * s) - 1);
    const x1 = Math.min(this.width - 1, Math.ceil((cx + reach) * s) + 1);
    const y0 = Math.max(0, Math.floor((cy - reach) * s) - 1);
    const y1 = Math.min(this.height - 1, Math.ceil((cy + reach) * s) + 1);
    for (let py = y0; py <= y1; py++) {
      for (let px = x0; px <= x1; px++) {
        const d = sdf((px + 0.5) / s, (py + 0.5) / s) * s;
        const coverage = Math.max(0, Math.min(1, 0.5 - d));
        if (coverage <= 0) continue;
        const i = py * this.width + px;
        const src = Math.min(1, alpha) * coverage;
        this.data[i] = src + this.data[i] * (1 - src);
      }
    }
  }
}

function mod(v: number, m: number): number {
  return ((v % m) + m) % m;
}

function triangleSdf(px: number, py: number, a: [number, number], b: [number, number], c: [number, number]): number {
  const edges: [[number, number], [number, number]][] = [
    [a, b],
    [b, c],
    [c, a],
  ];
  let d = Number.POSITIVE_INFINITY;
  let sign = 0;
  for (const [[x1, y1], [x2, y2]] of edges) {
    const ex = x2 - x1;
    const ey = y2 - y1;
    const wx = px - x1;
    const wy = py - y1;
    const t = Math.max(0, Math.min(1, (wx * ex + wy * ey) / (ex * ex + ey * ey || 1)));
    d = Math.min(d, Math.hypot(wx - ex * t, wy - ey * t));
    sign += Math.sign(ex * wy - ey * wx);
  }
  return Math.abs(sign) === 3 ? -d : d;
}
