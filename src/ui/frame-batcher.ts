/**
 * Coalesce many updates into at most one per frame.
 *
 * The stream used to call setState for every token, so the whole App
 * re-rendered 50-150 times a second and fell seconds behind the model on long
 * replies. Tokens now go into a ref and `schedule()` asks for one flush per
 * frame (~30 fps by default), which is as fast as anyone can read.
 */
export interface FrameBatcher {
  /** Ask for a flush at the next frame; repeated calls before then are free. */
  schedule(): void;
  /** Run a pending flush now (end of a reply, before a tool call is shown). */
  flushNow(): void;
  /** Drop a pending flush (the live turn was cleared). */
  cancel(): void;
  /** Change the frame interval for the next scheduled flush (clamped to 16-66 ms). */
  setInterval(ms: number): void;
}

export const STREAM_FRAME_MS = 33;
export const STREAM_FRAME_MIN_MS = 16;
export const STREAM_FRAME_MAX_MS = 66;

export function createFrameBatcher(flush: () => void, intervalMs = STREAM_FRAME_MS): FrameBatcher {
  let timer: ReturnType<typeof setTimeout> | null = null;
  let nextInterval = intervalMs;
  const run = () => {
    timer = null;
    flush();
  };
  return {
    schedule() {
      if (timer === null) timer = setTimeout(run, nextInterval);
    },
    flushNow() {
      if (timer === null) return;
      clearTimeout(timer);
      run();
    },
    cancel() {
      if (timer !== null) clearTimeout(timer);
      timer = null;
    },
    setInterval(ms: number) {
      nextInterval = Math.max(STREAM_FRAME_MIN_MS, Math.min(STREAM_FRAME_MAX_MS, Math.round(ms)));
    },
  };
}
