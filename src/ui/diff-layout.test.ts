import { describe, expect, it } from "vitest";
import { SPLIT_DIFF_MIN_WIDTH, showSplitDiff } from "./transcript-helpers";

describe("showSplitDiff", () => {
  const wide = SPLIT_DIFF_MIN_WIDTH + 20;

  it("uses one full-width column for a new file or a pure addition", () => {
    expect(showSplitDiff(wide, { additions: 18, removals: 0 })).toBe(false);
  });

  it("uses one column for a pure removal", () => {
    expect(showSplitDiff(wide, { additions: 0, removals: 4 })).toBe(false);
  });

  it("goes side by side for a real change in a wide window", () => {
    expect(showSplitDiff(wide, { additions: 3, removals: 2 })).toBe(true);
  });

  it("stays in one column in a narrow window", () => {
    expect(showSplitDiff(SPLIT_DIFF_MIN_WIDTH - 1, { additions: 3, removals: 2 })).toBe(false);
  });
});
