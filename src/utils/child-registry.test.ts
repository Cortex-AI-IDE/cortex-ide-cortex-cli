import { describe, expect, it, vi } from "vitest";
import { trackChild, trackedChildCount, untrackChild } from "./child-registry";

function fakeChild() {
  const listeners: Record<string, Array<() => void>> = {};
  return {
    pid: 1234,
    kill: vi.fn(),
    once: (event: string, handler: () => void) => {
      const bucket = listeners[event] ?? [];
      bucket.push(handler);
      listeners[event] = bucket;
      return undefined;
    },
    emit: (event: string) => {
      for (const handler of listeners[event] ?? []) handler();
    },
  };
}

describe("child registry", () => {
  it("tracks a child until it exits", () => {
    const before = trackedChildCount();
    const child = fakeChild();

    trackChild(child as unknown as Parameters<typeof trackChild>[0]);
    expect(trackedChildCount()).toBe(before + 1);

    child.emit("exit");
    expect(trackedChildCount()).toBe(before);
  });

  it("forgets a child that was untracked deliberately", () => {
    const before = trackedChildCount();
    const child = fakeChild();

    trackChild(child as unknown as Parameters<typeof trackChild>[0]);
    untrackChild(child as unknown as Parameters<typeof trackChild>[0]);

    expect(trackedChildCount()).toBe(before);
  });
});
