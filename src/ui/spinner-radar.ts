/**
 * Cortex radar motion: a pure, original dot-grid animation used by the compact
 * spinners. It takes the useful ideas of a sweeping head, a fading trail and a
 * steady centre, but the geometry, timing and rendering here are Cortex's own.
 *
 * No terminal writes and no React here. Given a time in seconds, the functions
 * below return brightness levels; callers decide how to paint them.
 */

/** Grid side. 4×4 dots fit a single braille cell (2×4 dots) with room to breathe. */
export const RADAR_SPAN = 4;

/** Seconds for one full sweep of every ring. */
export const RADAR_LOOP_SECONDS = 1.6;

/** Brightness of a dot the head has not reached yet. */
export const RADAR_IDLE_LEVEL = 0.18;

export type RadarDot = {
  x: number;
  y: number;
  /** Loop phase 0..1 at which the head passes this dot. */
  at: number;
  /** Distance from the grid centre, for ring ordering. */
  ring: number;
};

/**
 * The 16 dots of the 4×4 grid, each assigned the phase at which the sweeping
 * head passes it. Rings are measured from the grid centre, so dots on the same
 * square ring light in sequence and the motion reads as a clockwise sweep.
 */
export const RADAR_DOTS: readonly RadarDot[] = (() => {
  const dots: RadarDot[] = [];
  const center = (RADAR_SPAN - 1) / 2;
  for (let y = 0; y < RADAR_SPAN; y++) {
    for (let x = 0; x < RADAR_SPAN; x++) {
      const dx = x - center;
      const dy = y - center;
      const ring = Math.max(Math.abs(dx), Math.abs(dy));
      const at = (((Math.atan2(dx, -dy) / (2 * Math.PI)) % 1) + 1) % 1;
      dots.push({ x, y, at: Math.round(at * 1000) / 1000, ring });
    }
  }
  return dots;
})();

/** Linear interpolation between stops in a 0..1 loop. */
function sample(stops: readonly (readonly [number, number])[], phase: number): number {
  const p = ((phase % 1) + 1) % 1;
  for (let i = 1; i < stops.length; i++) {
    const [endAt, endLevel] = stops[i];
    if (p <= endAt) {
      const [startAt, startLevel] = stops[i - 1];
      const span = endAt - startAt || 1;
      return startLevel + (endLevel - startLevel) * ((p - startAt) / span);
    }
  }
  return stops[stops.length - 1][1];
}

/**
 * Brightness curve for a dot `since` (0..1) of a loop after the head passed it.
 * The head flashes bright, then the trail falls away smoothly to idle.
 */
export function radarLevel(since: number): number {
  return sample(
    [
      [0, 1],
      [0.08, 0.9],
      [0.24, 0.5],
      [0.48, 0.22],
      [0.72, 0.06],
      [1, 0],
    ],
    since,
  );
}

/** Brightness of one dot at loop phase `phase` 0..1. */
export function radarDotLevel(dot: RadarDot, phase: number): number {
  const since = (((phase - dot.at) % 1) + 1) % 1;
  return RADAR_IDLE_LEVEL + (1 - RADAR_IDLE_LEVEL) * radarLevel(since);
}

/** All 16 dot levels at time `t` seconds, in row-major order. */
export function radarLevels(t: number, loopSeconds = RADAR_LOOP_SECONDS): number[] {
  const phase = (t / loopSeconds) % 1;
  return RADAR_DOTS.map((dot) => radarDotLevel(dot, phase));
}

/** Braille dot bit for a 4×4 grid position (braille cells are 2 columns × 4 rows). */
const BRAILLE_BITS = [
  [0x01, 0x08],
  [0x02, 0x10],
  [0x04, 0x20],
  [0x40, 0x80],
];

/**
 * Render the radar grid as braille characters. Each dot whose level clears
 * `threshold` lights its braille bit. The head moves, so the glyphs change;
 * the returned brightness is the brightest dot, for terminal colour blending.
 * Two braille cells cover the full 4×4 grid.
 */
export function radarBrailleFrame(t: number, loopSeconds: number, threshold = 0.45): { chars: string; alpha: number } {
  const levels = radarLevels(t, loopSeconds);
  let alpha = 0;
  const chars = [0, 1].map((cellIndex) => {
    let bits = 0;
    for (let y = 0; y < 4; y++) {
      for (let x = 0; x < 2; x++) {
        const level = levels[y * 4 + cellIndex * 2 + x];
        alpha = Math.max(alpha, level);
        if (level >= threshold) bits |= BRAILLE_BITS[y][x];
      }
    }
    return String.fromCharCode(0x2800 + bits);
  });
  return { chars: chars.join(""), alpha };
}
