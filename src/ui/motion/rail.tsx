import {
  type OptimizedBuffer,
  parseColor,
  Renderable,
  type RenderableOptions,
  type RenderContext,
  type RGBA,
} from "@opentui/core";
import { extend } from "@opentui/react";
import { mixOklab } from "../color/oklab";
import { attackDecay, clamp, coast, intensityAt } from "./easing";
import { motionSupport } from "./enabled";

/**
 * The spine of an assistant turn: a one-column rail down its left edge.
 *
 * - `still`: faint, no motion.
 * - `live`: the conduction pulse. A band of light runs down the rail toward
 *   the newest line while the agent works (head 2 rows, tail 6).
 * - `settle`: the completion pulse. The rail glows once and settles back to
 *   faint, then stops ticking.
 *
 * Without colour motion (animations off, or a terminal without truecolor,
 * where blended shades snap and flicker), `live` draws the rail in the glow
 * colour and `settle` draws it still. See docs/plans/tui-design-v2-plan.md §2.4.
 */
export type RailMode = "still" | "live" | "settle";

const LIVE_PERIOD_MS = 1400;
const LIVE_HEAD = 2;
const LIVE_TAIL = 6;
const LIVE_PEAK = 0.9;
const SETTLE_MS = 1200;
const SETTLE_ATTACK = 0.12;
const SETTLE_PEAK = 0.6;
const RAIL_FPS = 30;
const RAMP_STEPS = 16;

const BODY = "┃";
const END_CAP = "╹";

type RailOptions = RenderableOptions<RailRenderable> & {
  color?: string;
  glow?: string;
  mode?: RailMode;
  /** End the rail with a cap on its last row (the turn's last row). */
  cap?: boolean;
};

export class RailRenderable extends Renderable {
  private _color = "#5b6371";
  private _glow = "#9ba9ff";
  private _mode: RailMode = "still";
  /** The mode last given as a prop; `_mode` drops to "still" by itself once a settle ends. */
  private requested: RailMode | undefined;
  private _cap = false;
  private ramp: RGBA[] = [];
  private elapsed = 0;
  private readonly motion = motionSupport().colorMotion;

  constructor(ctx: RenderContext, options: RailOptions) {
    super(ctx, { width: 1, flexShrink: 0, ...options });
    if (options.color) this._color = options.color;
    if (options.glow) this._glow = options.glow;
    if (options.cap) this._cap = true;
    this.buildRamp();
    this.mode = options.mode ?? "still";
  }

  private buildRamp(): void {
    this.ramp = Array.from({ length: RAMP_STEPS + 1 }, (_, i) =>
      parseColor(mixOklab(this._glow, this._color, i / RAMP_STEPS)),
    );
  }

  private colorAt(intensity: number): RGBA {
    return this.ramp[Math.round(clamp(intensity) * RAMP_STEPS)] as RGBA;
  }

  set color(value: string) {
    if (value === this._color) return;
    this._color = value;
    this.buildRamp();
    this.requestRender();
  }

  set glow(value: string) {
    if (value === this._glow) return;
    this._glow = value;
    this.buildRamp();
    this.requestRender();
  }

  set cap(value: boolean) {
    if (value === this._cap) return;
    this._cap = value;
    this.requestRender();
  }

  set mode(value: RailMode) {
    if (value === this.requested) return;
    this.requested = value;
    this._mode = value;
    this.elapsed = 0;
    this.animationFps = this.motion && value !== "still" ? RAIL_FPS : undefined;
    this.requestRender();
  }

  protected override onAnimationTick(deltaTime: number): void {
    this.elapsed += deltaTime;
    if (this._mode === "settle" && this.elapsed >= SETTLE_MS) {
      this._mode = "still";
      this.animationFps = undefined;
    } else if (this._mode === "live") {
      this.elapsed %= LIVE_PERIOD_MS;
    }
    this.requestRender();
  }

  /** Brightness of row `y` (0 = rail colour, 1 = glow colour). */
  private intensity(y: number, height: number): number {
    if (this._mode === "live") {
      if (!this.motion) return 1;
      const front = -LIVE_HEAD + coast(this.elapsed / LIVE_PERIOD_MS) * (height + LIVE_HEAD + LIVE_TAIL);
      return LIVE_PEAK * intensityAt(y, front, LIVE_HEAD, LIVE_TAIL);
    }
    if (this._mode === "settle" && this.motion) {
      return attackDecay(Math.min(1, this.elapsed / SETTLE_MS), SETTLE_ATTACK, SETTLE_PEAK, 0);
    }
    return 0;
  }

  protected override renderSelf(buffer: OptimizedBuffer): void {
    const height = this.height;
    if (!this.visible || height <= 0) return;
    const transparent = parseColor("transparent");
    for (let y = 0; y < height; y++) {
      const glyph = this._cap && y === height - 1 ? END_CAP : BODY;
      buffer.drawText(glyph, this.screenX, this.screenY + y, this.colorAt(this.intensity(y, height)), transparent);
    }
  }
}

extend({ "turn-rail": RailRenderable });

declare module "@opentui/react" {
  interface OpenTUIComponents {
    "turn-rail": typeof RailRenderable;
  }
}

/**
 * Lays `children` out as usual and draws the rail down their left edge, in
 * column `left`, over the full height (any top padding included, so rails of
 * consecutive rows join into one line). The rail is an overlay: the content
 * does not move, so `left` must be an empty padding column.
 */
export function Railed({
  color,
  glow,
  mode = "still",
  cap = false,
  left = 0,
  paddingTop = 0,
  children,
}: {
  color: string;
  glow: string;
  mode?: RailMode;
  cap?: boolean;
  left?: number;
  paddingTop?: number;
  children: React.ReactNode;
}) {
  return (
    <box flexDirection="column" flexShrink={0} paddingTop={paddingTop}>
      {children}
      <turn-rail position="absolute" left={left} top={0} bottom={0} color={color} glow={glow} mode={mode} cap={cap} />
    </box>
  );
}
