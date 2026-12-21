import { describe, expect, it } from "vitest";
import { DEFAULT_MAX_TOOL_ROUNDS, parseMaxToolRounds } from "./tool-rounds";

describe("parseMaxToolRounds", () => {
  it("defaults when no value is given", () => {
    expect(parseMaxToolRounds(undefined)).toBe(DEFAULT_MAX_TOOL_ROUNDS);
    expect(parseMaxToolRounds("")).toBe(DEFAULT_MAX_TOOL_ROUNDS);
    expect(parseMaxToolRounds("   ")).toBe(DEFAULT_MAX_TOOL_ROUNDS);
  });

  it("accepts positive integers", () => {
    expect(parseMaxToolRounds("1")).toBe(1);
    expect(parseMaxToolRounds("25")).toBe(25);
  });

  it("rejects zero, negatives, fractions, and garbage instead of silently using 400", () => {
    expect(() => parseMaxToolRounds("0")).toThrow(/positive integer/);
    expect(() => parseMaxToolRounds("-3")).toThrow(/positive integer/);
    expect(() => parseMaxToolRounds("2.5")).toThrow(/positive integer/);
    expect(() => parseMaxToolRounds("abc")).toThrow(/positive integer/);
  });
});
