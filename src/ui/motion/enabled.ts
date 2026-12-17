import { loadUserSettings } from "../../utils/settings";

/**
 * Whether the UI may move. Two levels:
 * - `animations`: anything that changes over time (spinners, sweeps, pulses).
 * - `colorMotion`: effects that blend colours frame by frame (fade-in,
 *   shimmer). They need a truecolor terminal: on 256 colours every blended
 *   shade snaps to the nearest palette entry and the motion reads as flicker.
 */
export interface MotionSupport {
  animations: boolean;
  colorMotion: boolean;
}

export function resolveMotion(env: Record<string, string | undefined>, setting: boolean | undefined): MotionSupport {
  const off = Boolean(env.CORTEX_NO_ANIMATION) || setting === false;
  const colorterm = (env.COLORTERM ?? "").toLowerCase();
  const truecolor = colorterm === "truecolor" || colorterm === "24bit";
  return { animations: !off, colorMotion: !off && truecolor };
}

let cached: MotionSupport | null = null;

/** Resolved once per process from the environment and user settings. */
export function motionSupport(): MotionSupport {
  if (!cached) {
    let setting: boolean | undefined;
    try {
      setting = loadUserSettings().animations;
    } catch {
      setting = undefined;
    }
    cached = resolveMotion(process.env, setting);
  }
  return cached;
}
