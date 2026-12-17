import { type BoxOptions, BoxRenderable, parseColor, type RenderContext, RGBA } from "@opentui/core";
import { extend } from "@opentui/react";
import { smootherstep } from "./easing";
import { motionSupport } from "./enabled";

const EASE_MS = 90;
const EASE_FPS = 60;

/**
 * Blend two colours. "No background" is transparent black, so toward or from
 * it only the opacity moves: the colour itself stays, and the highlight fades
 * out instead of first darkening toward black.
 */
const lerp = (a: RGBA, b: RGBA, p: number): RGBA => {
  const from = a.a === 0 ? RGBA.fromValues(b.r, b.g, b.b, 0) : a;
  const to = b.a === 0 ? RGBA.fromValues(a.r, a.g, a.b, 0) : b;
  return RGBA.fromValues(
    from.r + (to.r - from.r) * p,
    from.g + (to.g - from.g) * p,
    from.b + (to.b - from.b) * p,
    from.a + (to.a - from.a) * p,
  );
};

/**
 * OpenTUI's box, with background changes eased over 90 ms instead of
 * snapping: a selection highlight glides between rows of a menu, and a theme
 * previewed in /theme cross-fades. The first background is set at once, as
 * before; nothing else about the box changes. No easing without colour
 * motion (animations off, or no truecolor).
 */
export class EasedBoxRenderable extends BoxRenderable {
  private from: RGBA | undefined;
  private to: RGBA | undefined;
  private elapsed = 0;
  private readonly ease = motionSupport().colorMotion;

  constructor(ctx: RenderContext, options: BoxOptions) {
    super(ctx, options);
  }

  override get backgroundColor(): RGBA {
    return super.backgroundColor;
  }

  override set backgroundColor(value: RGBA | string | undefined) {
    // During construction BoxRenderable stores the first colour itself; `ease` is not set yet then.
    if (!this.ease) {
      super.backgroundColor = value;
      return;
    }
    const next = parseColor(value ?? "transparent");
    const settled = this.to ?? super.backgroundColor;
    if (next.equals(settled)) return;
    this.from = super.backgroundColor;
    this.to = next;
    this.elapsed = 0;
    this.animationFps = EASE_FPS;
  }

  protected override onAnimationTick(deltaTime: number): void {
    if (!this.from || !this.to) {
      this.animationFps = undefined;
      return;
    }
    this.elapsed = Math.min(EASE_MS, this.elapsed + deltaTime);
    const progress = smootherstep(this.elapsed / EASE_MS);
    super.backgroundColor = progress >= 1 ? this.to : lerp(this.from, this.to, progress);
    if (progress >= 1) {
      this.from = undefined;
      this.to = undefined;
      this.animationFps = undefined;
    }
  }
}

/** Make every `<box>` in the React tree an eased box. Imported once, before the first render. */
extend({ box: EasedBoxRenderable });
