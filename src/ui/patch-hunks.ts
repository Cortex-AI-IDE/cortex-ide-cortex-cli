/**
 * Hunk bookkeeping for patches that were cut after they were written.
 *
 * The diff renderer rejects a patch whose `@@ -a,b +c,d @@` counts disagree
 * with the lines below it, and draws "Error parsing diff" in its place. Any
 * code that drops lines from a patch has to correct those counts.
 */

const HUNK_HEADER = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;

export interface HunkHeader {
  oldStart: number;
  oldCount: number;
  newStart: number;
  newCount: number;
  /** What follows the closing `@@`, usually the enclosing function. */
  suffix: string;
}

export function parseHunkHeader(line: string): HunkHeader | null {
  const match = line.match(HUNK_HEADER);
  if (!match) return null;
  return {
    oldStart: Number(match[1]),
    oldCount: match[2] === undefined ? 1 : Number(match[2]),
    newStart: Number(match[3]),
    newCount: match[4] === undefined ? 1 : Number(match[4]),
    suffix: line.slice(match[0].length),
  };
}

/**
 * True at a `---` / `+++` pair that opens a file. Inside a hunk a removed
 * `-- x` followed by an added `++ y` looks the same, so the `@@` is required.
 */
export function isFileHeaderAt(lines: string[], i: number): boolean {
  return (
    (lines[i] ?? "").startsWith("--- ") &&
    (lines[i + 1] ?? "").startsWith("+++ ") &&
    parseHunkHeader(lines[i + 2] ?? "") !== null
  );
}

export function isBodyLine(line: string): boolean {
  return line.startsWith("+") || line.startsWith("-") || line.startsWith(" ");
}

/** An empty side is written with the line before it, so its start is one lower. */
function range(start: number, declared: number, actual: number): string {
  const first = declared === 0 ? start + 1 : start;
  return `${actual === 0 ? Math.max(0, first - 1) : first},${actual}`;
}

/** Rewrite each hunk header of a one-file patch whose counts do not match its lines. */
export function fixHunkCounts(lines: string[]): string[] {
  const out = [...lines];
  for (let i = 0; i < lines.length; i++) {
    const header = parseHunkHeader(lines[i]);
    if (!header) continue;

    let oldCount = 0;
    let newCount = 0;
    for (let j = i + 1; j < lines.length; j++) {
      const line = lines[j];
      if (line.startsWith("\\")) continue;
      if (!isBodyLine(line)) break;
      if (!line.startsWith("+")) oldCount++;
      if (!line.startsWith("-")) newCount++;
    }

    if (oldCount === header.oldCount && newCount === header.newCount) continue;
    const oldRange = range(header.oldStart, header.oldCount, oldCount);
    const newRange = range(header.newStart, header.newCount, newCount);
    out[i] = `@@ -${oldRange} +${newRange} @@${header.suffix}`;
  }
  return out;
}
