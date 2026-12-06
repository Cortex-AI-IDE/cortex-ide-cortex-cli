import { afterEach, describe, expect, it, vi } from "vitest";
import { createUpdateProgressReporter } from "./update-progress";

afterEach(() => {
  vi.useRealTimers();
});

describe("createUpdateProgressReporter", () => {
  it("animates checking and downloading progress, then clears its line", () => {
    vi.useFakeTimers();
    const writes: string[] = [];
    const reporter = createUpdateProgressReporter({ isTTY: true, write: (text) => writes.push(text) }, 100);

    expect(reporter).toBeDefined();
    expect(writes[0]).toContain("Checking for a newer Cortex CLI");

    reporter?.onProgress({ received: 1024 * 1024, total: 2 * 1024 * 1024 });
    expect(writes.at(-1)).toContain("Downloading cortex 1.0 / 2.0 MB");

    const beforeTick = writes.length;
    vi.advanceTimersByTime(100);
    expect(writes).toHaveLength(beforeTick + 1);
    expect(writes.at(-1)).toContain("Downloading cortex 1.0 / 2.0 MB");

    reporter?.finish();
    expect(writes.at(-1)).toMatch(/^\r +\r$/);
  });

  it("does not emit carriage-return progress when output is not a TTY", () => {
    expect(createUpdateProgressReporter({ isTTY: false, write: () => {} })).toBeUndefined();
  });
});
