import { describe, expect, it } from "vitest";
import { resolveMotion } from "./enabled";

describe("resolveMotion", () => {
  it("is on by default, with colour motion only on truecolor terminals", () => {
    expect(resolveMotion({ COLORTERM: "truecolor" }, undefined)).toEqual({ animations: true, colorMotion: true });
    expect(resolveMotion({ COLORTERM: "24bit" }, undefined)).toEqual({ animations: true, colorMotion: true });
    expect(resolveMotion({}, undefined)).toEqual({ animations: true, colorMotion: false });
  });

  it("is off with the env switch or the setting", () => {
    expect(resolveMotion({ COLORTERM: "truecolor", CORTEX_NO_ANIMATION: "1" }, undefined)).toEqual({
      animations: false,
      colorMotion: false,
    });
    expect(resolveMotion({ COLORTERM: "truecolor" }, false)).toEqual({ animations: false, colorMotion: false });
    expect(resolveMotion({ COLORTERM: "truecolor" }, true)).toEqual({ animations: true, colorMotion: true });
  });
});
