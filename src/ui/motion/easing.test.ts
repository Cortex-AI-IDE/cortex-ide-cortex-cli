import { describe, expect, it } from "vitest";
import { attackDecay, clamp, coast, intensityAt, smootherstep } from "./easing";

describe("easing", () => {
  it("clamps to 0..1", () => {
    expect(clamp(-1)).toBe(0);
    expect(clamp(0.4)).toBe(0.4);
    expect(clamp(2)).toBe(1);
  });

  it("smootherstep is fixed at the ends and the midpoint", () => {
    expect(smootherstep(0)).toBe(0);
    expect(smootherstep(1)).toBe(1);
    expect(smootherstep(0.5)).toBeCloseTo(0.5);
  });

  it("coast is continuous, monotonic and ends at 0 and 1", () => {
    expect(coast(0)).toBe(0);
    expect(coast(1)).toBeCloseTo(1);
    let previous = -1;
    for (let i = 0; i <= 100; i++) {
      const value = coast(i / 100);
      expect(value).toBeGreaterThanOrEqual(previous);
      previous = value;
    }
    // No jump where the ramps meet the linear middle.
    expect(coast(0.2 - 1e-9)).toBeCloseTo(coast(0.2 + 1e-9), 6);
    expect(coast(0.8 - 1e-9)).toBeCloseTo(coast(0.8 + 1e-9), 6);
  });

  it("intensityAt peaks at the front and fades to zero past head and tail", () => {
    expect(intensityAt(10, 10, 4, 18)).toBe(1);
    expect(intensityAt(14, 10, 4, 18)).toBe(0);
    expect(intensityAt(10 - 18, 10, 4, 18)).toBe(0);
    expect(intensityAt(5, 10, 4, 18)).toBeGreaterThan(intensityAt(0, 10, 4, 18));
  });

  it("attackDecay rises to the peak then settles at rest", () => {
    expect(attackDecay(0, 0.2, 1, 0)).toBe(0);
    expect(attackDecay(0.2, 0.2, 1, 0)).toBeCloseTo(1);
    expect(attackDecay(1, 0.2, 1, 0.25)).toBeCloseTo(0.25);
  });
});
