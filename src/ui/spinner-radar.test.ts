import { describe, expect, it } from "vitest";
import { RADAR_DOTS, RADAR_IDLE_LEVEL, RADAR_LOOP_SECONDS, RADAR_SPAN, radarLevel, radarLevels } from "./spinner-radar";

describe("radar motion", () => {
  it("has a full square grid with ring positions", () => {
    expect(RADAR_DOTS).toHaveLength(RADAR_SPAN * RADAR_SPAN);
    expect(RADAR_DOTS.every((dot) => dot.x >= 0 && dot.x < RADAR_SPAN && dot.y >= 0 && dot.y < RADAR_SPAN)).toBe(true);
    expect(RADAR_DOTS.some((dot) => dot.ring === 0.5)).toBe(true);
    expect(RADAR_DOTS.some((dot) => dot.ring === 1.5)).toBe(true);
  });

  it("lights a dot brightly at any moment", () => {
    for (let i = 0; i < 40; i++) {
      const levels = radarLevels((i / 40) * RADAR_LOOP_SECONDS);
      expect(Math.max(...levels)).toBeGreaterThan(0.8);
    }
  });

  it("sweeps different dots over time", () => {
    const brightest = new Set<number>();
    for (let i = 0; i < 40; i++) {
      brightest.add(
        radarLevels((i / 40) * RADAR_LOOP_SECONDS).indexOf(Math.max(...radarLevels((i / 40) * RADAR_LOOP_SECONDS))),
      );
    }
    expect(brightest.size).toBeGreaterThan(4);
  });

  it("fades the trail from bright to idle", () => {
    expect(radarLevel(0)).toBeCloseTo(1);
    expect(radarLevel(0.5)).toBeLessThan(0.5);
    expect(radarLevel(0.99)).toBeLessThan(RADAR_IDLE_LEVEL + 0.1);
  });

  it("loops smoothly", () => {
    const a = radarLevels(0);
    const b = radarLevels(RADAR_LOOP_SECONDS);
    expect(b).toEqual(a);
  });

  it("is deterministic", () => {
    expect(radarLevels(0.42)).toEqual(radarLevels(0.42));
  });
});
