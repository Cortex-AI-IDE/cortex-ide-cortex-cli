import { EventEmitter } from "events";
import { describe, expect, it } from "vitest";
import {
  cursorColumns,
  makeWidthPadder,
  probeWidthRules,
  stripWidthPadding,
  terminalClusterWidth,
  WIDTH_PAD,
  widthRulesFromProbe,
} from "./text-width-rules";

// VTE / glibc: every spacing vowel sign and every joined consonant takes a cell.
const VTE = { spacingMarks: true, joinedLetters: true };
// OpenTUI's view, for these tests: one cell per cluster (two for wide ones).
const engineWidth = (cluster: string) => (/[\u3000-\u9FFF]/.test(cluster) ? 2 : 1);
const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const clusters = (s: string) => [...segmenter.segment(s)].map((x) => x.segment);
// The pads count one cell each; the zero-width space between them none.
const engineTotal = (s: string) =>
  clusters(s).reduce((sum, c) => sum + (c === WIDTH_PAD ? 1 : c === "\u200B" ? 0 : engineWidth(c)), 0);

describe("terminalClusterWidth", () => {
  it("counts like glibc wcwidth for Malayalam, Hindi and Tamil", () => {
    const total = (s: string) => clusters(s).reduce((sum, c) => sum + terminalClusterWidth(c, VTE), 0);
    expect(total("മലയാളം")).toBe(6);
    expect(total("കിട്ടി")).toBe(5);
    expect(total("हिन्दी")).toBe(5);
    expect(total("தமிழ்")).toBe(4);
    expect(total("café 日本")).toBe(9);
  });

  it("follows a terminal that joins consonants but not vowel signs", () => {
    expect(terminalClusterWidth("ട്ടി", { spacingMarks: true, joinedLetters: false })).toBe(2);
    expect(terminalClusterWidth("ട്ടി", { spacingMarks: false, joinedLetters: false })).toBe(1);
  });
});

describe("makeWidthPadder", () => {
  const pad = makeWidthPadder(VTE, engineWidth);

  it("pads each short cluster so OpenTUI and the terminal agree", () => {
    for (const s of ["മലയാളം", "കിട്ടി ഫയലിൽ", "हिन्दी", "தமிழ்"]) {
      const terminal = clusters(s).reduce((sum, c) => sum + terminalClusterWidth(c, VTE), 0);
      expect(engineTotal(pad(s))).toBe(terminal);
      expect(stripWidthPadding(pad(s))).toBe(s);
    }
  });

  it("leaves text without combining marks untouched", () => {
    const text = "Hello, 世界 — plain text 123";
    expect(pad(text)).toBe(text);
  });
});

describe("probe", () => {
  it("reads columns from cursor position reports", () => {
    expect(cursorColumns("\u001b[12;3R\u001b[12;3R")).toEqual([2, 2]);
    expect(cursorColumns("junk")).toEqual([]);
  });

  it("turns the reports into rules, or nothing when the terminal already agrees", () => {
    expect(widthRulesFromProbe(2, 2)).toEqual({ spacingMarks: true, joinedLetters: true });
    expect(widthRulesFromProbe(2, 1)).toEqual({ spacingMarks: true, joinedLetters: false });
    expect(widthRulesFromProbe(1, 1)).toBeNull();
    expect(widthRulesFromProbe(undefined, undefined)).toBeNull();
  });

  it("asks a terminal and reads its answers", async () => {
    const stdin = Object.assign(new EventEmitter(), {
      isTTY: true,
      isRaw: false,
      setRawMode(this: { isRaw: boolean }, raw: boolean) {
        this.isRaw = raw;
      },
      resume() {},
      pause() {},
    });
    const written: string[] = [];
    const stdout = {
      isTTY: true,
      write(chunk: string) {
        written.push(chunk);
        // A VTE-like terminal: "കാ" ends at column 3, "ക്ക" at column 3.
        setTimeout(() => stdin.emit("data", "\u001b[5;3R\u001b[5;3R"), 5);
        return true;
      },
    };
    const rules = await probeWidthRules({ stdin, stdout } as never, 300);
    expect(rules).toEqual({ spacingMarks: true, joinedLetters: true });
    expect(written.join("")).toContain("\u001b[6n");
    expect(stdin.isRaw).toBe(false);
  });

  it("gives up quietly when the terminal does not answer", async () => {
    const stdin = Object.assign(new EventEmitter(), {
      isTTY: true,
      isRaw: false,
      setRawMode() {},
      resume() {},
      pause() {},
    });
    const stdout = { isTTY: true, write: () => true };
    expect(await probeWidthRules({ stdin, stdout } as never, 50)).toBeNull();
  });
});
