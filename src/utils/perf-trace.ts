/**
 * In-memory performance counters for the TUI.
 *
 * The CLI owns the file logger; the React tree must not create a second one.
 * These counters are cheap, allocation-free after construction, and can be
 * drained once at exit into the existing `--debug` log stream.
 */
export interface PerfTrace {
  recordFlush(durationMs: number): void;
  recordStall(durationMs: number): void;
  snapshot(): { flushes: number; stalls: number; worstFlushMs: number };
  reset(): void;
}

export const STALL_THRESHOLD_MS = 50;

let sharedTrace: PerfTrace | undefined;

/** One process-wide trace, shared by the TUI and the CLI exit handler. */
export function getPerfTrace(): PerfTrace {
  sharedTrace ??= createPerfTrace();
  return sharedTrace;
}

export function createPerfTrace(): PerfTrace {
  let flushes = 0;
  let stalls = 0;
  let worstFlushMs = 0;
  return {
    recordFlush(durationMs: number) {
      flushes++;
      if (durationMs > worstFlushMs) worstFlushMs = durationMs;
      if (durationMs > STALL_THRESHOLD_MS) stalls++;
    },
    recordStall() {
      stalls++;
    },
    snapshot() {
      return { flushes, stalls, worstFlushMs: Math.round(worstFlushMs * 10) / 10 };
    },
    reset() {
      flushes = 0;
      stalls = 0;
      worstFlushMs = 0;
    },
  };
}
