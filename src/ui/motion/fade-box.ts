import { type BoxOptions, BoxRenderable, type RenderContext } from "@opentui/core";
import { smootherstep } from "./easing";

export const FADE_MS = 200;
const FADE_FPS = 60;

/**
 * A box whose whole subtree fades in from transparent when it is created.
 * OpenTUI's `opacity` blends a node and its children into what is behind
 * them, so this works for any content: prose, tables, code panels.
 * Ticks on the renderer's shared clock only while fading.
 */
export class FadeInBoxRenderable extends BoxRenderable {
  private elapsed = 0;

  /** `elapsed` resumes a fade already under way, for a block OpenTUI rebuilt mid-fade. */
  constructor(ctx: RenderContext, options: BoxOptions & { elapsed?: number }) {
    super(ctx, options);
    this.elapsed = Math.min(FADE_MS, Math.max(0, options.elapsed ?? 0));
    this.opacity = smootherstep(this.elapsed / FADE_MS);
    if (this.elapsed < FADE_MS) this.animationFps = FADE_FPS;
  }

  protected override onAnimationTick(deltaTime: number): void {
    this.elapsed = Math.min(FADE_MS, this.elapsed + deltaTime);
    this.opacity = smootherstep(this.elapsed / FADE_MS);
    if (this.elapsed >= FADE_MS) {
      this.opacity = 1;
      this.animationFps = undefined;
    }
    this.requestRender();
  }
}
