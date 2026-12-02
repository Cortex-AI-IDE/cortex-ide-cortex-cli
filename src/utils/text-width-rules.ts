/**
 * Width rules for complex scripts, without OpenTUI, so they can be tested
 * under Node. ui/text-width.ts wires them into the renderer; the reason for
 * all of this is explained there.
 */

/** How the terminal counts cells inside a grapheme cluster. */
export interface WidthRules {
  /** A spacing vowel sign (category Mc, e.g. "ാ" in "കാ") takes a cell. */
  spacingMarks: boolean;
  /** A consonant joined through a virama ("ക്ക") takes a cell of its own. */
  joinedLetters: boolean;
}

export const WIDTH_PAD = "\u1160";
// Two fillers in a row form one Hangul cluster (one cell), so consecutive
// fillers are kept apart by a zero-width space, which every side draws as nothing.
const PAD_SEPARATOR = "\u200B";

/** `count` cells of invisible padding. */
export function widthPadding(count: number): string {
  return Array.from({ length: count }, () => WIDTH_PAD).join(PAD_SEPARATOR);
}

const HAS_MARK = /[\p{Mn}\p{Mc}\p{Me}]/u;
const ZERO_WIDTH = /[\p{Mn}\p{Me}\p{Cf}\u1160-\u11FF]/u;
const SPACING_MARK = /\p{Mc}/u;
const LETTER = /\p{L}/u;
const WIDE =
  /[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{1F300}-\u{1F64F}\u{1F900}-\u{1F9FF}\u{20000}-\u{3FFFD}]/u;

/** Cells a terminal that follows `rules` gives one grapheme cluster. */
export function terminalClusterWidth(cluster: string, rules: WidthRules): number {
  let width = 0;
  let first = true;
  for (const ch of cluster) {
    if (ch === WIDTH_PAD || (ZERO_WIDTH.test(ch) && ch !== "\u00AD")) {
      first = false;
      continue;
    }
    if (SPACING_MARK.test(ch)) {
      if (rules.spacingMarks) width += 1;
    } else if (!first && LETTER.test(ch)) {
      if (rules.joinedLetters) width += WIDE.test(ch) ? 2 : 1;
    } else {
      width += WIDE.test(ch) ? 2 : 1;
    }
    first = false;
  }
  return width;
}

/**
 * A function that pads text so OpenTUI's cell count matches the terminal's.
 * `engineWidth` is OpenTUI's width for one cluster. Text without combining
 * marks is returned untouched, which is nearly all text.
 */
export function makeWidthPadder(rules: WidthRules, engineWidth: (cluster: string) => number): (text: string) => string {
  const segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
  const cache = new Map<string, number>();
  const deficit = (cluster: string): number => {
    let d = cache.get(cluster);
    if (d === undefined) {
      d = Math.max(0, terminalClusterWidth(cluster, rules) - engineWidth(cluster));
      if (cache.size > 5000) cache.clear();
      cache.set(cluster, d);
    }
    return d;
  };
  return (text: string): string => {
    if (!text || !HAS_MARK.test(text)) return text;
    let out = "";
    for (const { segment } of segmenter.segment(text)) {
      // The padding goes before the cluster: OpenTUI writes the pads (which do
      // not move the terminal's cursor), then the cluster (which the terminal
      // draws across all its cells), then re-places the cursor where it expects
      // the next cell, and that is exactly where the terminal's cursor already
      // is. Padding after the cluster would land behind that re-placement.
      if (HAS_MARK.test(segment)) {
        const d = deficit(segment);
        if (d > 0) out += widthPadding(d);
      }
      out += segment;
    }
    return out;
  };
}

export function stripWidthPadding(text: string): string {
  if (!text.includes(WIDTH_PAD)) return text;
  return text
    .split(PAD_SEPARATOR + WIDTH_PAD)
    .join("")
    .split(WIDTH_PAD)
    .join("");
}

interface ProbeStreams {
  stdin: NodeJS.ReadStream;
  stdout: NodeJS.WriteStream;
}

/**
 * Ask the terminal how many cells it gives "കാ" (consonant + spacing vowel
 * sign) and "ക്ക" (two consonants joined by a virama), by printing each at the
 * start of the line and reading the cursor position report. Returns null
 * when it is not a terminal, it does not answer, or it already draws these
 * as one cell each (nothing to fix).
 */
export async function probeWidthRules(
  { stdin, stdout }: ProbeStreams = { stdin: process.stdin, stdout: process.stdout },
  timeoutMs = 400,
): Promise<WidthRules | null> {
  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") return null;
  const probes = ["കാ", "ക്ക"];
  const wasRaw = stdin.isRaw;
  let received = "";
  const onData = (chunk: Buffer | string) => {
    received += chunk.toString();
  };
  try {
    stdin.setRawMode(true);
    stdin.on("data", onData);
    stdin.resume();
    // Each probe: back to column 1, print it, ask where the cursor is.
    stdout.write(`${probes.map((p) => `\r${p}\x1b[6n`).join("")}\r\x1b[2K`);
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline && cursorColumns(received).length < probes.length) {
      await new Promise((resolve) => setTimeout(resolve, 15));
    }
  } catch {
    return null;
  } finally {
    stdin.off("data", onData);
    stdin.pause();
    try {
      stdin.setRawMode(wasRaw);
    } catch {
      /* stdin closed */
    }
  }
  const columns = cursorColumns(received);
  return widthRulesFromProbe(columns[0], columns[1]);
}

/** Cells before the cursor in each cursor position report (ESC [ row ; col R). */
export function cursorColumns(received: string): number[] {
  const columns: number[] = [];
  for (const part of received.split("\u001b[").slice(1)) {
    const match = /^(\d+);(\d+)R/.exec(part);
    if (match) columns.push(Number(match[2]) - 1);
  }
  return columns;
}

/** Cells the terminal reported for "കാ" and "ക്ക" -> rules, or null if OpenTUI already agrees. */
export function widthRulesFromProbe(markCells: number | undefined, joinedCells: number | undefined): WidthRules | null {
  if (markCells === undefined || joinedCells === undefined) return null;
  const rules = { spacingMarks: markCells >= 2, joinedLetters: joinedCells >= 2 };
  return rules.spacingMarks || rules.joinedLetters ? rules : null;
}
