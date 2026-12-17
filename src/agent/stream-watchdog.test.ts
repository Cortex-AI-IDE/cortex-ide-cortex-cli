import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StreamStallError, StreamWatchdog, watchdogTimeouts } from "./stream-watchdog";

describe("StreamWatchdog", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  const make = () => {
    const onStall = vi.fn();
    const watchdog = new StreamWatchdog({ idleMs: 1_000, firstMs: 3_000, onStall });
    return { watchdog, onStall };
  };

  it("waits longer for the first event, then the idle time between events", () => {
    const { watchdog, onStall } = make();
    vi.advanceTimersByTime(2_900);
    expect(onStall).not.toHaveBeenCalled();
    watchdog.activity();
    vi.advanceTimersByTime(900);
    watchdog.activity();
    vi.advanceTimersByTime(999);
    expect(onStall).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onStall).toHaveBeenCalledOnce();
    expect(onStall).toHaveBeenCalledWith(1_000);
    expect(watchdog.stalled).toBe(true);
  });

  it("does not fire while a tool is running", () => {
    const { watchdog, onStall } = make();
    watchdog.activity();
    watchdog.toolStarted("a");
    vi.advanceTimersByTime(60_000);
    expect(onStall).not.toHaveBeenCalled();
    watchdog.toolFinished("a");
    vi.advanceTimersByTime(1_000);
    expect(onStall).toHaveBeenCalledOnce();
  });

  it("never fires after stop", () => {
    const { watchdog, onStall } = make();
    watchdog.stop();
    vi.advanceTimersByTime(10_000);
    expect(onStall).not.toHaveBeenCalled();
  });
});

describe("watchdogTimeouts", () => {
  it("defaults to 2 min between events and 5 min before the first", () => {
    expect(watchdogTimeouts({})).toEqual({ idleMs: 120_000, firstMs: 300_000 });
  });
  it("takes one override for both, and 0 turns it off", () => {
    expect(watchdogTimeouts({ CORTEX_STREAM_IDLE_TIMEOUT_MS: "5000" })).toEqual({ idleMs: 5_000, firstMs: 5_000 });
    expect(watchdogTimeouts({ CORTEX_STREAM_IDLE_TIMEOUT_MS: "0" })).toBeNull();
  });
});

describe("StreamStallError", () => {
  it("reads as a timeout, so the turn retry treats it as transient", () => {
    expect(new StreamStallError(120_000).message).toMatch(/timed out/);
  });
});
