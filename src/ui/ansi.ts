/**
 * ANSI handling for text that came out of a shell.
 *
 * Tool output is written for a terminal, not for a text node. A command that
 * prints colours (`ls --color`, `git --color`, `npm test`) hands us escape
 * sequences; rendered literally they corrupt the transcript with stray
 * characters, and they also break any length or line count we compute first.
 *
 * Everything here is pure, so the rules are testable without a terminal.
 * Escape sequences are built from character codes rather than written inline,
 * so this file contains no raw control bytes.
 */

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

/**
 * Three families, in the order a terminal would read them:
 *  - CSI, `ESC [ params intermediates final` (colours, cursor moves, clears)
 *  - OSC, `ESC ] … BEL` or `ESC ] … ESC \` (window title, hyperlinks)
 *  - two character escapes, `ESC` plus one byte from `@` to `_`
 */
const ANSI_PATTERN = new RegExp(
  [`${ESC}\\[[0-?]*[ -/]*[@-~]`, `${ESC}\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\)`, `${ESC}[@-_]`].join("|"),
  "g",
);

/** Remove every ANSI escape sequence. Text and newlines are left alone. */
export function stripAnsi(text: string): string {
  if (!text) return "";
  return text.replace(ANSI_PATTERN, "");
}

/**
 * Collapse the progress-bar idiom. A shell writing `10%\r50%\r100%` expects the
 * terminal to overwrite the line; a text node would show all three. Keep the
 * last state of each line, which is what the user actually saw.
 */
export function collapseCarriageReturns(text: string): string {
  if (!text.includes("\r")) return text;
  return text
    .split("\n")
    .map((line) => {
      const parts = line.split("\r");
      return parts[parts.length - 1] ?? "";
    })
    .join("\n");
}

/**
 * The one call sites should use: normalise shell text into something safe to
 * render. Strip escapes first, then collapse overwrites, so no decision about
 * line count is ever made on text that still contains sequences.
 */
export function cleanToolOutput(text: string): string {
  return collapseCarriageReturns(stripAnsi(text));
}

/** True when the string carries ANSI escapes, useful for tests and logging. */
export function hasAnsi(text: string): boolean {
  ANSI_PATTERN.lastIndex = 0;
  return ANSI_PATTERN.test(text);
}
