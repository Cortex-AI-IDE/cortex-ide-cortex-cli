import { describe, expect, it } from "vitest";
import { AlphaCanvas } from "./spinner-canvas";
import { drawLargeSpinner, largeSpinnerRows } from "./spinner-draw";
import {
  blendColor,
  GENERIC_SPINNER_COLOR,
  SPINNER_COLORS,
  SPINNER_KINDS,
  SPINNER_WIDTH,
  spinnerForTool,
  spinnerFrame,
} from "./spinners";

describe("compact spinners", () => {
  it.each(SPINNER_KINDS)("%s keeps one width and always shows something", (kind) => {
    for (let i = 0; i < 60; i++) {
      const frame = spinnerFrame(kind, i * 0.06);
      expect(frame.cells).toHaveLength(SPINNER_WIDTH[kind]);
      expect(frame.chars).toBe(frame.cells.map((c) => c.char).join(""));
      expect(frame.cells.some((c) => c.char !== " " && c.alpha > 0)).toBe(true);
      for (const c of frame.cells) {
        expect(c.alpha).toBeGreaterThanOrEqual(0);
        expect(c.alpha).toBeLessThanOrEqual(1);
      }
    }
  });

  it("data stack shows all four rows on every frame, including the first", () => {
    for (let i = 0; i < 60; i++) {
      const { cells } = spinnerFrame("stack", i * 0.06);
      expect(cells).toHaveLength(4);
      expect(cells.every((c) => c.char !== " " && c.alpha > 0)).toBe(true);
    }
    expect(spinnerFrame("stack", 0).chars.trim()).toHaveLength(4);
  });

  it("mermaid lights its four diamonds in turn", () => {
    const lit = new Set<number>();
    for (let i = 0; i < 40; i++) {
      lit.add(spinnerFrame("mermaid", i * 0.06).cells.findIndex((c) => c.char === "◆"));
    }
    expect([...lit].sort()).toEqual([0, 1, 2, 3]);
  });

  it.each(SPINNER_KINDS)("%s renders a Unicode character and animates", (kind) => {
    const frames = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const frame = spinnerFrame(kind, i * 0.06);
      expect(frame.chars.length).toBeGreaterThan(0);
      expect(frame.alpha).toBeGreaterThanOrEqual(0);
      expect(frame.alpha).toBeLessThanOrEqual(1);
      frames.add(frame.chars);
    }
    // Each spinner should produce at least 2 different frames during animation
    expect(frames.size).toBeGreaterThan(1);
  });

  it("arc spinner rotates through different arc characters", () => {
    const chars = new Set<string>();
    for (let i = 0; i < 16; i++) {
      chars.add(spinnerFrame("arc", i * 0.1).chars);
    }
    // Should have multiple different arc characters
    expect(chars.size).toBeGreaterThan(2);
  });

  it("bars spinner produces 5 bar characters", () => {
    const frame = spinnerFrame("bars", 0.5);
    expect(frame.chars.length).toBe(5);
  });

  it("dots spinner produces 3 dot characters", () => {
    const frame = spinnerFrame("dots", 0.5);
    expect(frame.chars.length).toBe(3);
  });

  // The clock ticks every 60ms, but most spinners only have a handful of
  // distinct frames, so most ticks would repaint identical output. Returning
  // the same object for an unchanged frame lets React's useSyncExternalStore
  // bail out of the re-render instead of redrawing the terminal.
  describe("frame identity", () => {
    it("reuses the same object while the visible frame is unchanged", () => {
      const first = spinnerFrame("dots", 0);
      // 0.06s later dots is still on the same of its three frames.
      expect(spinnerFrame("dots", 0.06)).toBe(first);
    });

    it("returns a new object once the frame changes", () => {
      const first = spinnerFrame("dots", 0);
      // dots advances every 1/1.4s.
      expect(spinnerFrame("dots", 0.5)).not.toBe(first);
    });

    it("keeps one cache per kind, so two spinners never share a frame", () => {
      const dots = spinnerFrame("dots", 0);
      const bars = spinnerFrame("bars", 0);
      expect(dots).not.toBe(bars);
      expect(spinnerFrame("dots", 0)).toBe(dots);
      expect(spinnerFrame("bars", 0)).toBe(bars);
    });

    it.each(SPINNER_KINDS)("%s reuses its object across a redundant tick", (kind) => {
      for (let i = 0; i < 60; i++) {
        const a = spinnerFrame(kind, i * 0.06);
        const b = spinnerFrame(kind, i * 0.06 + 0.001);
        const same = a.chars === b.chars && a.cells.every((c, j) => c.alpha === b.cells[j].alpha);
        expect(b === a).toBe(same);
      }
    });
  });
});

describe("spinner colours", () => {
  it("uses the design demo's colour for each spinner", () => {
    expect(SPINNER_COLORS.stack).toBe("#79c0ff");
    expect(SPINNER_COLORS.pen).toBe("#56d364");
    expect(SPINNER_COLORS.check).toBe("#e3b341");
    expect(SPINNER_COLORS.todo).toBe("#a89df0");
  });

  it("maps tools to desktop's spinner with the demo colour", () => {
    expect(spinnerForTool("bash")).toEqual({ kind: "dots", color: "#f0883e" });
    expect(spinnerForTool("read_file")).toEqual({ kind: "arc", color: "#58a6ff" });
    expect(spinnerForTool("write_file")).toEqual({ kind: "pen", color: "#56d364" });
    expect(spinnerForTool("glob")).toEqual({ kind: "scatter", color: "#d2a8ff" });
    expect(spinnerForTool("generate_plan")).toEqual({ kind: "check", color: "#e3b341" });
    expect(spinnerForTool("task")).toEqual({ kind: "nodes", color: "#ff7b72" });
  });

  it("falls back to the generic grid for tools desktop has no spinner for", () => {
    expect(spinnerForTool("computer_click")).toEqual({ kind: "grid", color: GENERIC_SPINNER_COLOR });
  });

  it("blends a colour onto the background like alpha", () => {
    expect(blendColor("#ffffff", "#000000", 1)).toBe("#ffffff");
    expect(blendColor("#ffffff", "#000000", 0)).toBe("#000000");
    expect(blendColor("#58a6ff", "#000000", 0.5)).toBe("#2c5380");
  });
});

describe("alpha canvas", () => {
  it("fills a circle with full coverage inside and anti-aliased edges", () => {
    const c = new AlphaCanvas(10, 10);
    c.fillCircle(20, 20, 12, 1);
    expect(c.at(5, 5)).toBeCloseTo(1);
    expect(c.at(0, 0)).toBe(0);
    const edge = Array.from(c.data).filter((a) => a > 0 && a < 1);
    expect(edge.length).toBeGreaterThan(0);
  });

  it("composites source-over", () => {
    const c = new AlphaCanvas(4, 4);
    c.fillRoundRect(0, 0, 40, 40, 0, 0.5);
    c.fillRoundRect(0, 0, 40, 40, 0, 0.5);
    expect(c.at(1, 1)).toBeCloseTo(0.75);
  });

  it("follows canvas arc rules: anticlockwise from 0 to 30° sweeps the long way", () => {
    const short = new AlphaCanvas(20, 20);
    short.strokeArc(20, 20, 15, 0, Math.PI / 6, false, 2, 1);
    const long = new AlphaCanvas(20, 20);
    long.strokeArc(20, 20, 15, 0, Math.PI / 6, true, 2, 1);
    const sum = (c: AlphaCanvas) => Array.from(c.data).reduce((a, b) => a + b, 0);
    expect(sum(long)).toBeGreaterThan(sum(short) * 5);
  });
});

describe("large spinners", () => {
  it.each(SPINNER_KINDS)("%s draws something and animates", (kind) => {
    const frames = new Set<string>();
    let peak = 0;
    for (let i = 0; i < 12; i++) {
      const c = drawLargeSpinner(kind, i * 0.13, 10, 10);
      peak = Math.max(peak, ...c.data);
      frames.add(Array.from(c.data, (a) => a.toFixed(2)).join(","));
    }
    expect(peak).toBeGreaterThan(0.5);
    expect(frames.size).toBeGreaterThan(3);
  });

  it("renders rows of half-block cells blended onto the background", () => {
    const rows = largeSpinnerRows("todo", 0.3, 10, 5, "#a89df0", "#000000");
    expect(rows).toHaveLength(5);
    expect(rows.every((r) => r.length === 10)).toBe(true);
    const cells = rows.flat();
    expect(cells.some((c) => c.char === "▀" && c.fg && c.bg)).toBe(true);
    expect(cells.some((c) => c.char === " " && !c.fg)).toBe(true);
  });

  it("snaps the thinking grid's squares to whole pixels with one-pixel gaps", () => {
    // 12×12 → 3-pixel cells: 2-pixel squares, 1-pixel gaps, corners empty.
    const c = drawLargeSpinner("grid", 1, 12, 12);
    const row = Array.from({ length: 12 }, (_, x) => c.at(x, 4) > 0);
    expect(row).toEqual([true, true, false, true, true, false, true, true, false, true, true, false]);
    expect(c.at(0, 0)).toBe(0);
    expect(c.at(10, 10)).toBe(0);
  });
});
