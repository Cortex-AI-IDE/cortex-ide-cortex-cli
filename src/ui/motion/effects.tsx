import { type OptimizedBuffer, type RenderContext, RGBA, type StyledText, type TextOptions } from "@opentui/core";
import { extend } from "@opentui/react";
import { clamp, coast, intensityAt, smootherstep } from "./easing";
import { motionSupport } from "./enabled";
import { MaskedTextRenderable } from "./masked-text";

const toRgba = (value: RGBA | string | undefined, fallback: RGBA): RGBA =>
  value === undefined ? fallback : typeof value === "string" ? RGBA.fromHex(value) : value;

/** Frames per second while an effect runs; the renderer's shared clock stops ticking a node once this is undefined. */
const EFFECT_FPS = 60;

// ── Fade-in ────────────────────────────────────────────────────────────────

const FADE_DURATION_MS = 200;
const FADE_FEATHER = 8;

type FadeInTextOptions = TextOptions & { backdrop?: RGBA | string; enabled?: boolean };

/**
 * Text that arrives with a short left-to-right sweep from the background
 * colour, instead of popping in. Runs once per mount, then draws as plain
 * text and frees its scratch buffer.
 */
export class FadeInTextRenderable extends MaskedTextRenderable {
  private _backdrop = RGBA.defaultBackground();
  private _enabled = true;
  private elapsed = 0;

  constructor(ctx: RenderContext, options: FadeInTextOptions) {
    super(ctx, options);
    this._backdrop = toRgba(options.backdrop, this._backdrop);
    this.setMatrixColor(this._backdrop);
    if (options.enabled === false) this._enabled = false;
    this.restart();
  }

  private get running(): boolean {
    return this._enabled && this.elapsed < FADE_DURATION_MS;
  }

  private restart(): void {
    this.animationFps = this.running ? EFFECT_FPS : undefined;
  }

  set backdrop(value: RGBA | string) {
    const next = toRgba(value, this._backdrop);
    if (next.equals(this._backdrop)) return;
    this._backdrop = next;
    this.setMatrixColor(next);
    this.requestRender();
  }

  set enabled(value: boolean) {
    if (value === this._enabled) return;
    this._enabled = value;
    this.restart();
    this.requestRender();
  }

  protected override onAnimationTick(deltaTime: number): void {
    this.elapsed = Math.min(FADE_DURATION_MS, this.elapsed + deltaTime);
    this.restart();
    if (!this.running) this.releaseScratch();
    this.requestRender();
  }

  protected override renderSelf(buffer: OptimizedBuffer): void {
    if (!this.running) {
      super.renderSelf(buffer);
      return;
    }
    if (!this.drawable) return;
    this.renderMasked(buffer, 1, (end) => {
      const front = -FADE_FEATHER + coast(this.elapsed / FADE_DURATION_MS) * (end + FADE_FEATHER * 2);
      return (column) => 1 - smootherstep(clamp((front - column) / FADE_FEATHER));
    });
  }
}

// ── Shimmer ────────────────────────────────────────────────────────────────

const SHIMMER_PERIOD_MS = 1200;
const SHIMMER_HEAD = 4;
const SHIMMER_TAIL = 18;

type ShimmerTextOptions = TextOptions & { shimmer?: RGBA | string; enabled?: boolean };

/** A busy label with a band of light sweeping across it on a loop. */
export class ShimmerTextRenderable extends MaskedTextRenderable {
  private _shimmer = RGBA.defaultForeground();
  private _enabled = true;
  private elapsed = 0;

  constructor(ctx: RenderContext, options: ShimmerTextOptions) {
    super(ctx, options);
    this._shimmer = toRgba(options.shimmer, this._shimmer);
    this.setMatrixColor(this._shimmer);
    if (options.enabled === false) this._enabled = false;
    this.animationFps = this._enabled ? EFFECT_FPS : undefined;
  }

  set shimmer(value: RGBA | string) {
    const next = toRgba(value, this._shimmer);
    if (next.equals(this._shimmer)) return;
    this._shimmer = next;
    this.setMatrixColor(next);
    this.requestRender();
  }

  set enabled(value: boolean) {
    if (value === this._enabled) return;
    this._enabled = value;
    this.animationFps = value ? EFFECT_FPS : undefined;
    if (!value) this.releaseScratch();
    this.requestRender();
  }

  protected override onAnimationTick(deltaTime: number): void {
    this.elapsed = (this.elapsed + deltaTime) % SHIMMER_PERIOD_MS;
    this.requestRender();
  }

  protected override renderSelf(buffer: OptimizedBuffer): void {
    if (!this._enabled) {
      super.renderSelf(buffer);
      return;
    }
    if (!this.drawable) return;
    this.renderMasked(buffer, 0, (end) => {
      const front = -SHIMMER_HEAD + coast(this.elapsed / SHIMMER_PERIOD_MS) * (end + SHIMMER_HEAD + SHIMMER_TAIL);
      return (column) => intensityAt(column, front, SHIMMER_HEAD, SHIMMER_TAIL);
    });
  }
}

// ── React ──────────────────────────────────────────────────────────────────

extend({ "fade-text": FadeInTextRenderable, "shimmer-text": ShimmerTextRenderable });

declare module "@opentui/react" {
  interface OpenTUIComponents {
    "fade-text": typeof FadeInTextRenderable;
    "shimmer-text": typeof ShimmerTextRenderable;
  }
}

interface EffectTextProps {
  /** The text: a string, or styled text from `t\`...\`` for mixed colours. */
  content: string | StyledText;
  fg?: string;
  bg?: string;
  attributes?: number;
  flexShrink?: number;
  wrapMode?: "none" | "char" | "word";
}

/**
 * Text that fades in from `backdrop` (the colour behind it) when it mounts.
 * Give it a stable `key` per item, so re-renders don't replay the fade.
 */
export function FadeInText({
  backdrop,
  animate = true,
  ...text
}: EffectTextProps & { backdrop: string; animate?: boolean }) {
  return <fade-text {...text} backdrop={backdrop} enabled={animate && motionSupport().colorMotion} />;
}

/** A busy label ("Thinking…", "Running command…") with a light band sweeping across it. */
export function ShimmerText({
  shimmer,
  active = true,
  ...text
}: EffectTextProps & { shimmer: string; active?: boolean }) {
  return <shimmer-text {...text} shimmer={shimmer} enabled={active && motionSupport().colorMotion} />;
}
