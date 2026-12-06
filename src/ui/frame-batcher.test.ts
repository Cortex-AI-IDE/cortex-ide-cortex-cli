import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFrameBatcher } from "./frame-batcher";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("createFrameBatcher", () => {
  it("runs once per frame however many times it is scheduled", () => {
    const flush = vi.fn();
    const b = createFrameBatcher(flush, 33);
    for (let i = 0; i < 100; i++) b.schedule();
    expect(flush).not.toHaveBeenCalled();
    vi.advanceTimersByTime(33);
    expect(flush).toHaveBeenCalledTimes(1);
    b.schedule();
    vi.advanceTimersByTime(33);
    expect(flush).toHaveBeenCalledTimes(2);
  });

  it("flushNow runs immediately and drops the pending frame", () => {
    const flush = vi.fn();
    const b = createFrameBatcher(flush, 33);
    b.schedule();
    b.flushNow();
    expect(flush).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(100);
    expect(flush).toHaveBeenCalledTimes(1);
  });

  it("cancel drops the pending frame without running it", () => {
    const flush = vi.fn();
    const b = createFrameBatcher(flush, 33);
    b.schedule();
    b.cancel();
    vi.advanceTimersByTime(100);
    expect(flush).not.toHaveBeenCalled();
  });

  it("flushNow with nothing pending does nothing", () => {
    const flush = vi.fn();
    createFrameBatcher(flush, 33).flushNow();
    expect(flush).not.toHaveBeenCalled();
  });

  it("setInterval clamps to 16-66 ms and affects the next frame", () => {
    const flush = vi.fn();
    const b = createFrameBatcher(flush, 33);
    b.setInterval(4);
    b.schedule();
    vi.advanceTimersByTime(15);
    expect(flush).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(flush).toHaveBeenCalledTimes(1);

    b.setInterval(500);
    b.schedule();
    vi.advanceTimersByTime(66);
    expect(flush).toHaveBeenCalledTimes(2);
  });
});
