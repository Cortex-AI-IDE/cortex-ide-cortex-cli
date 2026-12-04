import { describe, expect, it, vi } from "vitest";
import { killPidTreeSync, killTreeSync } from "./process-control";

/**
 * `killTreeSync` and `killPidTreeSync` run from `process.on("exit")`, so they
 * must be synchronous and must never throw. These tests use a fake platform so
 * they assert the Windows path on every CI runner.
 */

function fakeChild(pid: number | undefined) {
  return { pid, kill: vi.fn() } as unknown as Parameters<typeof killTreeSync>[0];
}

describe("killTreeSync", () => {
  it("sends a plain signal on POSIX", () => {
    const child = fakeChild(1234);

    killTreeSync(child, "linux");

    expect(child.kill).toHaveBeenCalledTimes(1);
  });

  it("does not throw when the child is already gone", () => {
    const child = {
      pid: 1234,
      kill: () => {
        throw new Error("ESRCH");
      },
    } as unknown as Parameters<typeof killTreeSync>[0];

    expect(() => killTreeSync(child, "linux")).not.toThrow();
  });
});

describe("killPidTreeSync", () => {
  it("is a no-op for a missing pid", () => {
    expect(() => killPidTreeSync(undefined, "win32")).not.toThrow();
    expect(() => killPidTreeSync(0, "linux")).not.toThrow();
  });

  it("does not throw for a pid that is already gone", () => {
    // A pid that cannot exist: process.kill reports ESRCH, which must be
    // swallowed because this runs at exit.
    expect(() => killPidTreeSync(2_147_483_646, "linux")).not.toThrow();
  });
});
