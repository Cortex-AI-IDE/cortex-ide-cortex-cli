/**
 * Easing curves for terminal motion. Pure functions of a progress value, so
 * every effect that uses them is deterministic and testable without a
 * renderer. Ported from opencode's `tab-pulse.tsx`.
 */

export const clamp = (value: number): number => Math.max(0, Math.min(1, value));

/** Ken Perlin's smootherstep: zero first and second derivative at both ends, so motion starts and stops without a jolt. */
export const smootherstep = (value: number): number => value * value * value * (value * (value * 6 - 15) + 10);

/**
 * Eased ramp in, constant speed through the middle, eased ramp out. Used for
 * sweeps that cross a line of text: they should glide, not crawl at the edges
 * the way smootherstep would over the whole run.
 */
export const coast = (value: number): number => {
  const ramp = 0.2;
  if (value < ramp) return (value * value) / (2 * ramp * (1 - ramp));
  if (value > 1 - ramp) return 1 - ((1 - value) * (1 - value)) / (2 * ramp * (1 - ramp));
  return (value - ramp / 2) / (1 - ramp);
};

/**
 * Brightness of cell `index` for a band of light whose front is at `front`:
 * a short soft head ahead of the front, a longer tail behind it.
 */
export const intensityAt = (index: number, front: number, head: number, tail: number): number => {
  const distance = front - index;
  return distance < 0 ? smootherstep(clamp(1 + distance / head)) : smootherstep(clamp(1 - distance / tail));
};

/** Rise to `peak` over the `attack` fraction of the run, then settle to `rest`. */
export const attackDecay = (progress: number, attack: number, peak: number, rest: number): number =>
  progress < attack
    ? peak * smootherstep(clamp(progress / attack))
    : peak - (peak - rest) * smootherstep(clamp((progress - attack) / (1 - attack)));
