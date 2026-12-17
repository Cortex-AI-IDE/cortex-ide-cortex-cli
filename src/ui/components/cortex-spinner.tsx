import { useSyncExternalStore } from "react";
import { motionSupport } from "../motion/enabled.js";
import { largeSpinnerRows } from "../spinner-draw.js";
import {
  blendColor,
  SPINNER_INTERVAL_MS,
  type SpinnerFrame,
  type SpinnerKind,
  type SpinnerStyle,
  spinnerFrame,
} from "../spinners.js";
import { dark } from "../theme.js";

/** Lowest brightness a compact spinner cell is drawn at, so dim tails stay visible on black. */
const MIN_CELL_ALPHA = 0.35;

/**
 * One shared clock for every spinner. Each spinner used to run its own timer
 * from when it mounted, so two on screen at once (e.g. "Planning next moves"
 * and the prompt) drifted apart. A single ticker hands all of them the same
 * timestamp, and stops when no spinner is mounted.
 */
const SPINNER_EPOCH = Date.now();
let spinnerNow = 0;
let ticker: ReturnType<typeof setInterval> | null = null;
const subscribers = new Set<() => void>();

function subscribeSpinnerClock(onTick: () => void): () => void {
  subscribers.add(onTick);
  if (!ticker) {
    spinnerNow = (Date.now() - SPINNER_EPOCH) / 1000;
    ticker = setInterval(() => {
      spinnerNow = (Date.now() - SPINNER_EPOCH) / 1000;
      for (const notify of subscribers) notify();
    }, SPINNER_INTERVAL_MS);
  }
  return () => {
    subscribers.delete(onTick);
    if (subscribers.size === 0 && ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  };
}

/** With animations off, spinners hold one still frame and never start the ticker. */
const subscribeStill = (): (() => void) => () => {};

function clockSubscriber(): (onTick: () => void) => () => void {
  return motionSupport().animations ? subscribeSpinnerClock : subscribeStill;
}

function useSpinnerClock(): number {
  return useSyncExternalStore(clockSubscriber(), () => spinnerNow);
}

/**
 * The spinner's current frame. `spinnerFrame` hands back the same object while
 * the drawing is unchanged, and useSyncExternalStore compares snapshots with
 * Object.is, so a tick that would draw the identical frame costs no render.
 */
function useSpinnerFrame(kind: SpinnerKind): SpinnerFrame {
  return useSyncExternalStore(clockSubscriber(), () => spinnerFrame(kind, spinnerNow));
}

/**
 * Compact one-line Cortex spinner. Each cell is tinted by its own brightness,
 * so a head glows while its trail fades. Use inside <text>.
 */
export function CortexSpinner({ kind, color, background = dark.background }: SpinnerStyle & { background?: string }) {
  const { cells } = useSpinnerFrame(kind);
  return (
    <>
      {cells.map((c, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a kind's cells are fixed in number and never reorder
        <span key={i} style={{ fg: blendColor(color, background, Math.max(MIN_CELL_ALPHA, c.alpha)) }}>
          {c.char}
        </span>
      ))}
    </>
  );
}

/**
 * Large true-colour Cortex spinner: the desktop demo's drawing rendered as
 * `cols`×`rows*2` square pixels. Renders its own rows, so place it in a <box>.
 */
export function CortexSpinnerLarge({
  kind,
  color,
  cols = 10,
  rows = 5,
  background = dark.background,
}: SpinnerStyle & { cols?: number; rows?: number; background?: string }) {
  const t = useSpinnerClock();
  return (
    <box flexDirection="column" flexShrink={0}>
      {largeSpinnerRows(kind, t, cols, rows, color, background).map((line, r) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: fixed-size pixel rows that never reorder
        <text key={r}>
          {line.map((cell, x) =>
            cell.fg ? (
              // biome-ignore lint/suspicious/noArrayIndexKey: fixed-size pixel cells that never reorder
              <span key={x} style={{ fg: cell.fg, bg: cell.bg }}>
                {cell.char}
              </span>
            ) : (
              cell.char
            ),
          )}
        </text>
      ))}
    </box>
  );
}
