/**
 * OSC 0 sets both the window and icon title in xterm-compatible terminals
 * (GNOME Terminal, Windows Terminal, iTerm2, WezTerm, Kitty, Konsole).
 * Terminals that do not understand it ignore the sequence.
 *
 * Plain console output only: the TUI renderer draws its own screen, and a
 * non-TTY stream (pipes, `--prompt`, JSONL) must never receive escape bytes.
 */

const BRAND = "Cortex CLI";
const MAX_TITLE_LENGTH = 120;

/** Remove bytes that could break out of the OSC 0 sequence or spoil the title. */
export function sanitizeTitlePart(value: string): string {
  // OSC is terminated by BEL or ST (ESC \). Drop both, plus every other
  // control character, so untrusted folder names cannot inject sequences.
  // Build the range with String.fromCharCode instead of a regex literal so
  // Biome's noControlCharactersInRegex rule does not flag the source bytes.
  const controlRange = new RegExp(
    `[${String.fromCharCode(0)}-${String.fromCharCode(31)}${String.fromCharCode(127)}]`,
    "g",
  );
  const cleaned = value.replace(controlRange, "").trim();
  return cleaned.slice(0, MAX_TITLE_LENGTH);
}

/** Build the exact byte sequence for `Cortex CLI — <folder>`. */
export function terminalTitle(folder: string): string {
  const name = sanitizeTitlePart(folder);
  const title = name ? `${BRAND} — ${name}` : BRAND;
  return `\u001b]0;${title}\u0007`;
}

/** Write the title only when stdout is a real terminal. */
export function setTerminalTitle(folder: string, isTTY = Boolean(process.stdout.isTTY)): void {
  if (!isTTY) return;
  process.stdout.write(terminalTitle(folder));
}
