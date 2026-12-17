import { type NativeResourceOwner, RGBA, SyntaxStyle } from "@opentui/core";
import { useRenderer } from "@opentui/react";
import type { Theme } from "./theme";

/**
 * One SyntaxStyle per theme, shared by every rich surface: markdown fences,
 * diff bodies and code previews. Building it per component would create a
 * fresh style object on every render and highlight the same file two
 * different ways depending on where it appeared.
 *
 * Since OpenTUI 0.9 a style is a native resource owned by a renderer's scene,
 * so the cache is per owner as well as per theme.
 */
const cache = new WeakMap<NativeResourceOwner, WeakMap<Theme, SyntaxStyle>>();

/** The shared style for `t`, owned by the current renderer. */
export function useSyntaxStyle(t: Theme): SyntaxStyle {
  return syntaxStyleFor(t, useRenderer().nativeScene);
}

export function syntaxStyleFor(t: Theme, owner: NativeResourceOwner): SyntaxStyle {
  let byTheme = cache.get(owner);
  if (!byTheme) {
    byTheme = new WeakMap();
    cache.set(owner, byTheme);
  }
  const cached = byTheme.get(t);
  if (cached) return cached;

  const style = SyntaxStyle.fromStyles(
    {
      default: { fg: RGBA.fromHex(t.text) },
      "markup.heading": { fg: RGBA.fromHex(t.mdHeading), bold: true },
      "markup.heading.1": { fg: RGBA.fromHex(t.mdHeading), bold: true },
      "markup.heading.2": { fg: RGBA.fromHex(t.mdHeading), bold: true },
      "markup.heading.3": { fg: RGBA.fromHex(t.mdHeading), bold: true },
      // OpenTUI 0.9 names bold "markup.strong"; "markup.bold" stays for other grammars.
      "markup.strong": { fg: RGBA.fromHex(t.mdBold), bold: true },
      "markup.bold": { fg: RGBA.fromHex(t.mdBold), bold: true },
      "markup.italic": { fg: RGBA.fromHex(t.mdItalic), italic: true },
      "markup.strikethrough": { fg: RGBA.fromHex(t.textMuted), dim: true },
      // An inline code chip, unless the theme gives it the page colour (Classic): then no fill, so it
      // reads the same on raised surfaces too.
      "markup.raw":
        t.mdCodeInlineBg === t.background
          ? { fg: RGBA.fromHex(t.mdCode) }
          : { fg: RGBA.fromHex(t.mdCode), bg: RGBA.fromHex(t.mdCodeInlineBg) },
      "markup.link": { fg: RGBA.fromHex(t.mdLink), underline: true },
      "markup.link.url": { fg: RGBA.fromHex(t.mdLink), underline: true },
      "markup.link.label": { fg: RGBA.fromHex(t.mdLinkText), underline: true },
      "markup.list": { fg: RGBA.fromHex(t.mdListBullet) },
      "markup.quote": { fg: RGBA.fromHex(t.mdQuote), italic: true },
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
    },
    owner,
  );

  byTheme.set(t, style);
  return style;
}
