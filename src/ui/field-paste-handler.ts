import { decodePasteBytes, type PasteEvent, type TextareaRenderable } from "@opentui/core";
import type { RefObject } from "react";
import { isBinaryPaste, sanitizePastedFieldText } from "./field-paste";

/**
 * Build the `onPaste` handler for one modal text field.
 *
 * `@opentui/core` sends a bracketed paste to the focused renderable's `onPaste`
 * listener and then to `handlePaste`, which no renderable implements. Without
 * this listener the text is accepted and dropped, which is why pasting into the
 * MCP server editor did nothing.
 *
 * @param ref the text area that should receive the text
 * @param singleLine true for label, command, url and cwd style fields
 */
export function pasteHandlerFor(
  ref: RefObject<TextareaRenderable | null>,
  singleLine: boolean,
): (event: PasteEvent) => void {
  return (event: PasteEvent) => {
    if (isBinaryPaste(event.metadata)) return;
    const text = sanitizePastedFieldText(decodePasteBytes(event.bytes), { singleLine });
    if (!text) return;
    event.preventDefault();
    ref.current?.insertText(text);
  };
}
