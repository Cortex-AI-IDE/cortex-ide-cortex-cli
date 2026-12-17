import { type NativeResourceOwner, OptimizedBuffer, TextBuffer, type WidthMethod } from "@opentui/core";

/**
 * Keep complex scripts (Malayalam, Hindi, Tamil, Bengali, Thai, ...) aligned.
 *
 * OpenTUI sizes text by grapheme cluster: "മലയാളം" is 4 cells, a vowel sign
 * or a consonant joined through a virama adds nothing. Grapheme-aware
 * terminals (Kitty, WezTerm, Ghostty) draw it that way too, but VTE (GNOME
 * Terminal, Ptyxis), xterm, Konsole and most others give every spacing
 * vowel sign a cell of its own, and often every joined consonant too: 6
 * cells. Each such sign then pushes the rest of the line right, and the cells
 * OpenTUI thinks are empty keep stale text (overlapping words, fragments at
 * the right edge). OpenTUI 0.9 does the same, so upgrading does not help.
 *
 * At startup the terminal is asked how wide two probe clusters are (cursor
 * position reports). If it counts more cells than OpenTUI, every cluster
 * that comes up short is followed by invisible U+1160 HANGUL JUNGSEONG
 * FILLER characters: OpenTUI counts each as one cell, terminals draw them as
 * nothing (zero width, default-ignorable). The padding is applied where text
 * enters OpenTUI's text buffers and removed again from copied text.
 */

export { makeWidthPadder, probeWidthRules, stripWidthPadding, WIDTH_PAD } from "../utils/text-width-rules";

/** OpenTUI's own width for a cluster, from its native encoder. */
export function openTuiClusterWidth(widthMethod: WidthMethod, owner: NativeResourceOwner): (cluster: string) => number {
  const buffer = OptimizedBuffer.create(4, 1, widthMethod, { owner });
  return (cluster: string) => {
    const encoded = buffer.encodeUnicode(cluster);
    if (!encoded) return 0;
    const width = encoded.data.reduce((sum, g) => sum + g.width, 0);
    buffer.freeUnicode(encoded);
    return width;
  };
}

let installed = false;

/**
 * Route every string OpenTUI draws through `pad`. Text buffers (labels,
 * markdown, code) and direct drawText calls are covered; the prompt's edit
 * buffer is a separate class and is left alone, so the cursor keeps matching
 * what was typed.
 */
export function installWidthPadding(pad: (text: string) => string): void {
  if (installed) return;
  installed = true;
  const tb = TextBuffer.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const setText = tb.setText;
  const append = tb.append;
  const setStyledText = tb.setStyledText;
  tb.setText = function (this: unknown, text: unknown) {
    return setText.call(this, typeof text === "string" ? pad(text) : text);
  };
  tb.append = function (this: unknown, text: unknown) {
    return append.call(this, typeof text === "string" ? pad(text) : text);
  };
  tb.setStyledText = function (this: unknown, styled: unknown) {
    const chunks = (styled as { chunks?: Array<{ text?: unknown }> } | null)?.chunks;
    if (!Array.isArray(chunks)) return setStyledText.call(this, styled);
    const padded = chunks.map((c) => (typeof c?.text === "string" ? { ...c, text: pad(c.text) } : c));
    return setStyledText.call(this, { ...(styled as object), chunks: padded });
  };
  const ob = OptimizedBuffer.prototype as unknown as Record<string, (...args: unknown[]) => unknown>;
  const drawText = ob.drawText;
  ob.drawText = function (this: unknown, text: unknown, ...rest: unknown[]) {
    return drawText.call(this, typeof text === "string" ? pad(text) : text, ...rest);
  };
}
