import { describe, expect, it } from "vitest";
import { createPerfTrace, STALL_THRESHOLD_MS } from "./perf-trace";

describe("createPerfTrace", () => {
  it("starts empty", () => {
    expect(createPerfTrace().snapshot()).toEqual({ flushes: 0, stalls: 0, worstFlushMs: 0 });
  });

  it("counts flushes and tracks the worst duration", () => {
    const trace = createPerfTrace();
    trace.recordFlush(4);
    trace.recordFlush(12.34);
    expect(trace.snapshot()).toEqual({ flushes: 2, stalls: 0, worstFlushMs: 12.3 });
  });

  it("counts a slow flush as a stall", () => {
    const trace = createPerfTrace();
    trace.recordFlush(STALL_THRESHOLD_MS + 1);
    expect(trace.snapshot().stalls).toBe(1);
  });

  it("reset clears all counters", () => {
    const trace = createPerfTrace();
    trace.recordFlush(100);
    trace.reset();
    expect(trace.snapshot()).toEqual({ flushes: 0, stalls: 0, worstFlushMs: 0 });
  });
});
