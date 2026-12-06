import { describe, expect, it } from "vitest";
import { splitSlackMessage } from "./limits";

describe("splitSlackMessage", () => {
  it("keeps a short message whole and drops an empty one", () => {
    expect(splitSlackMessage("hello")).toEqual(["hello"]);
    expect(splitSlackMessage("")).toEqual([]);
  });

  it("splits on a newline rather than in the middle of a line", () => {
    const text = `${"a".repeat(60)}\n${"b".repeat(60)}`;
    const parts = splitSlackMessage(text, 80);
    expect(parts).toHaveLength(2);
    expect(parts[0]).toBe(`${"a".repeat(60)}\n`);
    expect(parts.join("")).toBe(text);
  });

  it("falls back to a space, then to a hard cut for one long line", () => {
    const words = `${"w".repeat(50)} ${"v".repeat(50)}`;
    expect(splitSlackMessage(words, 60).join("")).toBe(words);
    const long = "x".repeat(150);
    const parts = splitSlackMessage(long, 60);
    expect(parts.map((p) => p.length)).toEqual([60, 60, 30]);
    expect(parts.join("")).toBe(long);
  });

  it("never exceeds the limit", () => {
    const text = "line\n".repeat(2000);
    for (const part of splitSlackMessage(text, 3900)) {
      expect(part.length).toBeLessThanOrEqual(3900);
    }
  });
});
