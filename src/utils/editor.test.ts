import { describe, expect, it } from "vitest";
import { resolveEditorCommand } from "./editor";

describe("resolveEditorCommand", () => {
  it("prefers VISUAL over EDITOR", () => {
    expect(resolveEditorCommand({ VISUAL: "vim", EDITOR: "nano" })).toBe("vim");
  });

  it("falls back to EDITOR when VISUAL is unset", () => {
    expect(resolveEditorCommand({ EDITOR: "nano" })).toBe("nano");
  });

  it("returns null when neither is set", () => {
    expect(resolveEditorCommand({})).toBeNull();
  });

  it("ignores an empty or whitespace-only value", () => {
    expect(resolveEditorCommand({ VISUAL: "   ", EDITOR: "  " })).toBeNull();
  });

  it("keeps arguments so a multi-word editor still works", () => {
    expect(resolveEditorCommand({ EDITOR: "code --wait" })).toBe("code --wait");
  });

  it("trims surrounding whitespace", () => {
    expect(resolveEditorCommand({ EDITOR: "  nvim  " })).toBe("nvim");
  });

  it("does not treat an empty VISUAL as a reason to ignore EDITOR", () => {
    expect(resolveEditorCommand({ VISUAL: "", EDITOR: "nano" })).toBe("nano");
  });
});
