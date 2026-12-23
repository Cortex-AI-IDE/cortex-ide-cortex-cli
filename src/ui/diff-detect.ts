/**
 * Command output often carries a patch: `git diff`, `git show`, `patch -p1`,
 * a test runner printing the fix it suggests. Rendered as flat text, those
 * lines lose the sign column, line numbers and row tint that make a diff
 * readable, and that flat text is exactly how they arrive from a shell.
 *
 * This module finds patch blocks inside arbitrary command output so the
 * transcript can hand them to the real diff renderer instead. It is pure:
 * text in, segments out, no theme and no rendering.
 */

import { parsePatch } from "diff";
import { fixHunkCounts, isBodyLine, isFileHeaderAt, parseHunkHeader } from "./patch-hunks";

export interface TextSegment {
  kind: "text";
  text: string;
}

export interface DiffSegment {
  kind: "diff";
  /** A unified diff with file headers, ready for the diff renderer. */
  patch: string;
  /** Best-effort file name for the row header. */
  filePath: string;
  additions: number;
  removals: number;
}

export type OutputSegment = TextSegment | DiffSegment;

/**
 * Blocks larger than this stay plain text. A diff that big is already
 * truncated by the transcript before it reaches here, so the cap only guards
 * against a pathological paste.
 */
export const MAX_DETECTED_DIFF_LINES = 400;

const HUNK = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;
const GIT_HEADER = /^diff --git a\/(.+) b\/(.+)$/;
const NEW_FILE = /^\+\+\+ (?:b\/)?(\S+)/;
const METADATA =
  /^(?:index |new file mode |deleted file mode |similarity index |rename from |rename to |old mode |new mode |Binary files )/;

/** A line that can only belong to a patch once a patch has started. */
function isDiffLine(line: string): boolean {
  if (line === "") return false;
  if (HUNK.test(line) || GIT_HEADER.test(line)) return true;
  if (line.startsWith("--- ") || line.startsWith("+++ ")) return true;
  if (METADATA.test(line)) return true;
  if (line.startsWith("\\ No newline")) return true;
  return line.startsWith("+") || line.startsWith("-") || line.startsWith(" ");
}

/**
 * A patch starts either at a `diff --git` header, at a `---` / `+++` file
 * header pair, or at a bare `@@` hunk. Anything weaker (a line that merely
 * starts with `-`) is treated as ordinary text, so a bulleted list is never
 * mistaken for a diff.
 */
function startsDiff(lines: string[], i: number): boolean {
  const line = lines[i];
  if (GIT_HEADER.test(line)) return true;
  if (HUNK.test(line)) return true;
  return line.startsWith("--- ") && (lines[i + 1] ?? "").startsWith("+++ ");
}

function filePathOf(lines: string[], fallback: string): string {
  for (const line of lines) {
    const git = line.match(GIT_HEADER);
    if (git) return git[2];
  }
  for (const line of lines) {
    const next = line.match(NEW_FILE);
    if (next && next[1] !== "/dev/null") return next[1];
  }
  return fallback;
}

/** Counts only below the first `@@`: there, `--- x` is a removed SQL comment, not a header. */
function countChanges(lines: string[]): { additions: number; removals: number } {
  let additions = 0;
  let removals = 0;
  const firstHunk = lines.findIndex((line) => HUNK.test(line));
  if (firstHunk === -1) return { additions, removals };
  for (const line of lines.slice(firstHunk)) {
    if (line.startsWith("+")) additions++;
    else if (line.startsWith("-")) removals++;
  }
  return { additions, removals };
}

/**
 * A bare hunk (`@@ ... @@` with no file header) is legal on the command line
 * but the diff renderer needs the file pair, so synthesise it from the path.
 */
function withFileHeaders(lines: string[], filePath: string): string {
  if (lines.some((line) => line.startsWith("--- "))) return lines.join("\n");
  return [`--- a/${filePath}`, `+++ b/${filePath}`, ...lines].join("\n");
}

/**
 * Take one file's patch starting at `start`: the renderer draws only the first
 * file of a patch, so a second file has to become its own segment. A hunk ends
 * when its declared lines have all been read, so indented or bulleted text
 * after a patch stays text.
 */
function readBlock(lines: string[], start: number): string[] {
  let end = start;
  let oldLeft = 0;
  let newLeft = 0;
  let inHunk = false;

  while (end < lines.length && isDiffLine(lines[end])) {
    const line = lines[end];
    const hunk = parseHunkHeader(line);
    const hunkOpen = inHunk && (oldLeft > 0 || newLeft > 0);
    if (end > start && GIT_HEADER.test(line)) break;
    if (inHunk && !hunkOpen && isFileHeaderAt(lines, end)) break;
    if (hunk) {
      inHunk = true;
      oldLeft = hunk.oldCount;
      newLeft = hunk.newCount;
    } else if (inHunk && isBodyLine(line)) {
      if (oldLeft === 0 && newLeft === 0) break;
      if (!line.startsWith("+")) oldLeft--;
      if (!line.startsWith("-")) newLeft--;
    }
    end++;
  }
  return lines.slice(start, end);
}

/** Last check before the renderer, which would draw an error instead of the text. */
function isParseable(patch: string): boolean {
  try {
    parsePatch(patch);
    return true;
  } catch {
    return false;
  }
}

/**
 * Split command output into plain-text runs and renderable diff blocks.
 * Adjacent text lines are merged so a long output still renders as one node.
 */
export function splitCommandOutput(text: string): OutputSegment[] {
  if (!text) return [];
  const lines = text.split("\n");
  const segments: OutputSegment[] = [];
  let textBuffer: string[] = [];

  const flushText = () => {
    if (textBuffer.length === 0) return;
    // An all-blank run is just the gap between two patches; rendering it
    // would add a stray empty block to the transcript.
    if (textBuffer.some((line) => line.trim() !== "")) {
      segments.push({ kind: "text", text: textBuffer.join("\n") });
    }
    textBuffer = [];
  };

  let i = 0;
  while (i < lines.length) {
    if (!startsDiff(lines, i)) {
      textBuffer.push(lines[i]);
      i++;
      continue;
    }

    const block = readBlock(lines, i);
    i += block.length;

    const hasHunk = block.some((line) => HUNK.test(line));
    const { additions, removals } = countChanges(block);
    const filePath = filePathOf(block, "command output");
    // `git diff | head`, or trimmed trailing blank context, leaves the last hunk short.
    const patch = withFileHeaders(fixHunkCounts(block), filePath);
    const renderable =
      block.length <= MAX_DETECTED_DIFF_LINES && additions + removals > 0 && hasHunk && isParseable(patch);

    if (!renderable) {
      textBuffer.push(...block);
      continue;
    }

    flushText();
    segments.push({
      kind: "diff",
      patch,
      filePath,
      additions,
      removals,
    });
  }

  flushText();
  return segments;
}

/** True when the output holds at least one patch worth rendering as a diff. */
export function hasDetectableDiff(text: string): boolean {
  return splitCommandOutput(text).some((segment) => segment.kind === "diff");
}

function lineCountOf(segment: OutputSegment): number {
  return segment.kind === "text" ? segment.text.split("\n").length : segment.patch.split("\n").length;
}

/**
 * Keep the last `maxLines` of a segmented output. Plain text is sliced at a
 * line boundary; a patch is atomic, because half a patch is not a patch (the
 * renderer needs the hunk header). An over-budget patch is still kept whole
 * when it is the only thing there, since it is the reason to look at the row.
 */
export function keepTail(
  segments: OutputSegment[],
  maxLines: number,
): { segments: OutputSegment[]; droppedLines: number } {
  const kept: OutputSegment[] = [];
  let used = 0;
  let cutIndex = segments.length;
  let partialDrop = 0;

  for (let i = segments.length - 1; i >= 0; i--) {
    const segment = segments[i];
    const available = maxLines - used;
    if (available <= 0) break;

    const cost = lineCountOf(segment);

    if (segment.kind === "diff") {
      if (cost > available && kept.length > 0) break;
      kept.unshift(segment);
      used += cost;
      cutIndex = i;
      continue;
    }

    if (cost <= available) {
      kept.unshift(segment);
      used += cost;
      cutIndex = i;
      continue;
    }

    const lines = segment.text.split("\n");
    const tail = lines.slice(lines.length - available);
    partialDrop = lines.length - tail.length;
    if (tail.length > 0) kept.unshift({ kind: "text", text: tail.join("\n") });
    cutIndex = i;
    break;
  }

  const droppedLines =
    segments.slice(0, cutIndex).reduce((total, segment) => total + lineCountOf(segment), 0) + partialDrop;

  return { segments: kept, droppedLines };
}
