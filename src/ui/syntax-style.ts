import { RGBA, SyntaxStyle } from "@opentui/core";
import type { Theme } from "./theme";

/**
 * One SyntaxStyle per theme, shared by every rich surface: markdown fences,
 * diff bodies and code previews. Building it per component would create a
 * fresh style object on every render and highlight the same file two
 * different ways depending on where it appeared.
 */
const cache = new WeakMap<Theme, SyntaxStyle>();

export function syntaxStyleFor(t: Theme): SyntaxStyle {
  const cached = cache.get(t);
  if (cached) return cached;

  const style = SyntaxStyle.fromStyles({
    default: { fg: RGBA.fromHex(t.text) },
    "markup.heading": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.heading.1": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.heading.2": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.heading.3": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.bold": { fg: RGBA.fromHex(t.mdBold), bold: true },
    "markup.italic": { fg: RGBA.fromHex(t.mdItalic), italic: true },
    "markup.raw": { fg: RGBA.fromHex(t.mdCode) },
    "markup.link": { fg: RGBA.fromHex(t.mdLink), underline: true },
    "markup.link.label": { fg: RGBA.fromHex(t.mdLinkText) },
    "markup.list": { fg: RGBA.fromHex(t.mdListBullet) },
    "markup.quote": { fg: RGBA.fromHex(t.mdItalic), italic: true },
    "markup.separator": { fg: RGBA.fromHex(t.mdHr) },
    code: { fg: RGBA.fromHex(t.mdCodeBlockFg), bg: RGBA.fromHex(t.mdCodeBlockBg) },
    keyword: { fg: RGBA.fromHex(t.synKeyword) },
    string: { fg: RGBA.fromHex(t.synString) },
    function: { fg: RGBA.fromHex(t.synFunction) },
    number: { fg: RGBA.fromHex(t.synNumber) },
    comment: { fg: RGBA.fromHex(t.synComment), italic: true },
    type: { fg: RGBA.fromHex(t.synType) },
    variable: { fg: RGBA.fromHex(t.text) },
    operator: { fg: RGBA.fromHex(t.textMuted) },
    punctuation: { fg: RGBA.fromHex(t.textMuted) },
  });

  cache.set(t, style);
  return style;
}
