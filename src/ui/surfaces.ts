import type { Theme } from "./theme";

/**
 * Scrollbars in the theme: a quiet thumb on a clear track. OpenTUI's default
 * is a fixed grey that ignores the theme, so every scrollbox spreads this.
 */
export function scrollbarStyle(t: Theme) {
  const bar = {
    trackOptions: {
      backgroundColor: "transparent",
      foregroundColor: t.textDim,
    },
  };
  return { verticalScrollbarOptions: bar, horizontalScrollbarOptions: bar };
}

/**
 * The dimming layer behind a modal: the theme's own background at 80%, so a
 * light theme dims toward white instead of toward a black wash.
 */
export function scrimColor(t: Theme): string {
  return `${t.background}cc`;
}
