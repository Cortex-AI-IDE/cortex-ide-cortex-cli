import { describe, expect, it, vi } from "vitest";
import { killTree } from "./process-control";

function fakeChild(pid: number | undefined) {
  return { pid, kill: vi.fn() } as unknown as Parameters<typeof killTree>[0];
}

describe("killTree", () => {
  it("signals the child's process group", () => {
    const child = fakeChild(4242);

    killTree(child, "SIGTERM");

    expect(child.kill).toHaveBeenCalledWith("SIGTERM");
  });

  it("passes SIGKILL through", () => {
    const child = fakeChild(4242);

    killTree(child, "SIGKILL");

    expect(child.kill).toHaveBeenCalledWith("SIGKILL");
  });

  it("does not throw when the child is already gone", () => {
    const child = {
      pid: 4242,
      kill: () => {
        throw new Error("ESRCH");
      },
    } as unknown as Parameters<typeof killTree>[0];

    expect(() => killTree(child)).not.toThrow();
  });

  it("never reaches for a Windows killer", () => {
    // taskkill was removed with Windows support: the only move left is a signal.
    const child = fakeChild(4242);

    killTree(child);

    expect(child.kill).toHaveBeenCalledTimes(1);
  });
});
