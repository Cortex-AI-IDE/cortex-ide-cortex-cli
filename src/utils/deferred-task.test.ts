import { describe, expect, it, vi } from "vitest";
import { deferStartupTask } from "./deferred-task";

describe("deferStartupTask", () => {
  it("does not run the task immediately", () => {
    const task = vi.fn();
    const schedule = vi.fn<(fn: () => void) => number>();
    deferStartupTask(task, schedule as unknown as typeof setTimeout);
    expect(task).not.toHaveBeenCalled();
    expect(schedule).toHaveBeenCalledOnce();
  });

  it("runs the task when the timer fires", async () => {
    const task = vi.fn();
    deferStartupTask(task, ((fn: () => void) => {
      queueMicrotask(fn);
      return 0;
    }) as unknown as typeof setTimeout);
    await Promise.resolve();
    await Promise.resolve();
    expect(task).toHaveBeenCalledOnce();
  });

  it("swallows task failures", async () => {
    const schedule = vi.fn<(fn: () => void) => number>((fn) => {
      queueMicrotask(fn);
      return 0;
    });
    expect(() =>
      deferStartupTask(
        () => {
          throw new Error("offline");
        },
        schedule as unknown as typeof setTimeout,
      ),
    ).not.toThrow();
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
});
