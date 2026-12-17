/**
 * Notices a model stream that has gone silent.
 *
 * Providers sometimes stop sending in the middle of a reply without closing
 * the connection. Nothing errors, so the turn would wait forever. The agent
 * calls `activity()` on every stream event; if none arrives for `idleMs`
 * (`firstMs` before the first one, since a large context can take a while to
 * start), `onStall` fires once.
 *
 * Silence is normal while a tool runs (a long build, an approval prompt), so
 * the timer is off whenever a tool call is pending.
 */
export const STREAM_IDLE_TIMEOUT_MS = 120_000;
export const STREAM_FIRST_EVENT_TIMEOUT_MS = 300_000;

export class StreamStallError extends Error {
  constructor(readonly silentMs: number) {
    super(
      `The model sent nothing for ${Math.round(silentMs / 1000)}s, so the request timed out. ` +
        "Anything it wrote so far is kept; send a message to continue.",
    );
    this.name = "StreamStallError";
  }
}

/** Timeouts from the environment: `CORTEX_STREAM_IDLE_TIMEOUT_MS` sets both (0 turns the watchdog off). */
export function watchdogTimeouts(env: Record<string, string | undefined> = process.env): {
  idleMs: number;
  firstMs: number;
} | null {
  const raw = env.CORTEX_STREAM_IDLE_TIMEOUT_MS;
  if (raw === undefined || raw === "")
    return { idleMs: STREAM_IDLE_TIMEOUT_MS, firstMs: STREAM_FIRST_EVENT_TIMEOUT_MS };
  const ms = Number(raw);
  if (!Number.isFinite(ms) || ms <= 0) return null;
  return { idleMs: ms, firstMs: ms };
}

interface Timers {
  set(fn: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

const realTimers: Timers = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};

export class StreamWatchdog {
  private handle: unknown;
  private readonly pending = new Set<string>();
  private seenEvent = false;
  private stopped = false;
  private _stalled = false;

  constructor(
    private readonly options: { idleMs: number; firstMs: number; onStall: (silentMs: number) => void },
    private readonly timers: Timers = realTimers,
  ) {
    this.arm();
  }

  get stalled(): boolean {
    return this._stalled;
  }

  /** A stream event arrived. */
  activity(): void {
    this.seenEvent = true;
    this.arm();
  }

  /** A tool call is running: silence is expected until it finishes. */
  toolStarted(id: string): void {
    this.pending.add(id);
    this.arm();
  }

  toolFinished(id: string): void {
    this.pending.delete(id);
    this.arm();
  }

  stop(): void {
    this.stopped = true;
    this.disarm();
  }

  private disarm(): void {
    if (this.handle !== undefined) this.timers.clear(this.handle);
    this.handle = undefined;
  }

  private arm(): void {
    this.disarm();
    if (this.stopped || this._stalled || this.pending.size > 0) return;
    const ms = this.seenEvent ? this.options.idleMs : this.options.firstMs;
    this.handle = this.timers.set(() => {
      this.handle = undefined;
      this._stalled = true;
      this.options.onStall(ms);
    }, ms);
  }
}
