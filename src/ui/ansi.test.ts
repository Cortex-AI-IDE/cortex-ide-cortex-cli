import { describe, expect, it } from "vitest";
import { cleanToolOutput, collapseCarriageReturns, hasAnsi, stripAnsi } from "./ansi";

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);

describe("stripAnsi", () => {
  it("removes colour codes but keeps the text", () => {
    expect(stripAnsi(`${ESC}[32madded${ESC}[0m`)).toBe("added");
    expect(stripAnsi(`${ESC}[1;38;5;208mbright${ESC}[m`)).toBe("bright");
  });

  it("removes the window title and hyperlink sequences", () => {
    expect(stripAnsi(`${ESC}]0;my title${BEL}visible`)).toBe("visible");
    expect(stripAnsi(`${ESC}]8;;https://x.test${BEL}link${ESC}]8;;${BEL}`)).toBe("link");
  });

  it("leaves plain text, newlines and tabs untouched", () => {
    const plain = "line one\n\tindented\nline three";
    expect(stripAnsi(plain)).toBe(plain);
  });

  it("handles empty input", () => {
    expect(stripAnsi("")).toBe("");
  });
});

describe("collapseCarriageReturns", () => {
  it("keeps the last state of a progress line", () => {
    expect(collapseCarriageReturns("10%\r50%\r100%")).toBe("100%");
  });

  it("leaves text without carriage returns alone", () => {
    expect(collapseCarriageReturns("a\nb")).toBe("a\nb");
  });

  it("handles a line that ends on a carriage return", () => {
    expect(collapseCarriageReturns("done\r")).toBe("");
  });
});

describe("cleanToolOutput", () => {
  it("normalises a coloured, overwriting shell line", () => {
    const raw = `${ESC}[31merror${ESC}[0m: bad\r${ESC}[32mfixed${ESC}[0m`;
    expect(cleanToolOutput(raw)).toBe("fixed");
  });

  it("gives a truthful line count, so truncation stays correct", () => {
    const raw = [`${ESC}[32m+1${ESC}[0m`, `${ESC}[31m-1${ESC}[0m`, "plain"].join("\n");
    expect(cleanToolOutput(raw).split("\n")).toHaveLength(3);
  });
});

describe("hasAnsi", () => {
  it("detects escapes and is repeatable across calls", () => {
    expect(hasAnsi(`${ESC}[32mx${ESC}[0m`)).toBe(true);
    // A global regex keeps lastIndex between calls; both must agree.
    expect(hasAnsi(`${ESC}[32mx${ESC}[0m`)).toBe(true);
    expect(hasAnsi("plain")).toBe(false);
    expect(hasAnsi("plain")).toBe(false);
  });
});
