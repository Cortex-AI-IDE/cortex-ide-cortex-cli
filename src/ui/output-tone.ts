/**
 * Reads meaning out of a command's output so the transcript can colour it.
 *
 * A tool result arrives as one string. Rendering it in a single colour throws
 * away information the command already decided: which test passed, which line
 * of a diff was added, whether the compiler complained. This module maps each
 * line to a small set of tones, and the view turns a tone into a colour.
 *
 * Pure and regex based, so it is testable without a terminal and costs one
 * pass over the text. Order matters: a diff header must be recognised before
 * the `-` prefix rule claims it as a removed line.
 */

export type OutputTone = "added" | "removed" | "hunk" | "success" | "failure" | "warning" | "info" | "plain";

/** Above this many lines the view renders plain text instead of per line spans. */
export const TONE_MAX_LINES = 200;

/** `--- a/file` and `+++ b/file` open a patch: the rule for `-` must not win. */
const PATCH_HEADER = /^(?:---|\+\+\+)(?:\s|$)/;
const HUNK_HEADER = /^@@ -\d+(?:,\d+)? \+\d+(?:,\d+)? @@/;
const RULE_LINE = /^(?:={2,}|-{3,}|\*{3,})$/;

const PASS_MARK = /^\s*(?:✓|✔|PASS|ok\b|\[ok\])/;
const FAIL_MARK = /^\s*(?:✗|✘|×|FAIL|not ok\b|\[fail\])/;
const SUMMARY_PASS = /\b\d+\s+passed\b|\ball tests passed\b|\b0 failed\b/i;
const SUMMARY_FAIL = /\b\d+\s+failed\b|\btests? failed\b/i;

/** `src/a.ts:12:4: error TS2322: ...`, the compiler and linter shape. */
const DIAGNOSTIC = /^\S+:\d+(?::\d+)?:?\s/;
const ERROR_WORD = /\b(?:error|fatal|exception|traceback|panic|cannot find)\b/i;
const WARN_WORD = /\b(?:warn|warning|deprecated)\b/i;

export function classifyOutputLine(rawLine: string): OutputTone {
  const line = rawLine.replace(/\s+$/, "");
  if (!line) return "plain";

  if (PATCH_HEADER.test(line) || HUNK_HEADER.test(line)) return "hunk";
  // A run of `-` is a separator, not a removed line, so this beats the prefix
  // rules below. Patch headers are already handled above.
  if (RULE_LINE.test(line)) return "info";
  if (line.startsWith("+")) return "added";
  if (line.startsWith("-")) return "removed";

  if (PASS_MARK.test(line)) return "success";
  if (FAIL_MARK.test(line)) return "failure";
  if (SUMMARY_FAIL.test(line)) return "failure";
  if (SUMMARY_PASS.test(line)) return "success";

  if (DIAGNOSTIC.test(line) && ERROR_WORD.test(line)) return "failure";
  if (DIAGNOSTIC.test(line) && WARN_WORD.test(line)) return "warning";
  if (ERROR_WORD.test(line)) return "failure";
  if (WARN_WORD.test(line)) return "warning";

  return "plain";
}

/** Classify a whole block, once, so the view does not re-run the rules per frame. */
export function classifyOutput(text: string): OutputTone[] {
  return text.split("\n").map(classifyOutputLine);
}

/** True when per line colouring is worth its cost for this block. */
export function toneIsWorthIt(lineCount: number): boolean {
  return lineCount > 0 && lineCount <= TONE_MAX_LINES;
}
