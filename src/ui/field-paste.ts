/**
 * Paste handling for the single-field text areas inside the TUI modals
 * (MCP server editor, sub-agent editor, credential dialogs).
 *
 * Why this exists: `@opentui/core` routes a bracketed paste to the focused
 * renderable's `onPaste` listener and then to `handlePaste`. No renderable in
 * 0.1.88 implements `handlePaste`, so a `<textarea>` without `onPaste` accepts
 * the event and silently drops the text. The prompt box has an `onPaste`; the
 * modal fields did not, which is why pasting into the MCP editor did nothing.
 *
 * These helpers are pure so the behaviour can be tested without a terminal.
 */

/** Escape sequences a terminal may leave in a paste payload. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: stripping escape bytes from a paste is the whole job here
const ESCAPE_SEQUENCE = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)?/g;

/** C0 controls and DEL, keeping tab and newline. */
// biome-ignore lint/suspicious/noControlCharactersInRegex: C0 controls are exactly what must be removed
const CONTROL_CHARS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;

/**
 * True when the terminal told us the clipboard held binary data (an image, for
 * example). Such a paste must never land in a text field as mojibake.
 */
export function isBinaryPaste(metadata: { kind?: string } | undefined): boolean {
  return metadata?.kind === "binary";
}

/**
 * Clean a pasted string for a modal text field.
 *
 * @returns the text to insert, or `null` when there is nothing usable.
 */
export function sanitizePastedFieldText(raw: string, options: { singleLine?: boolean } = {}): string | null {
  if (!raw) return null;

  let text = raw.replace(ESCAPE_SEQUENCE, "").replace(CONTROL_CHARS, "");
  text = text.replace(/\r\n?/g, "\n");

  // A single-line field takes the first line only, so a copied block cannot
  // turn "npx" into a multi-line command.
  text = options.singleLine ? (text.split("\n")[0] ?? "").trim() : text.trim();

  return text.length > 0 ? text : null;
}
