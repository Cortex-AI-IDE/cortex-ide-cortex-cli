import { describe, expect, it } from "vitest";
import { splitStreamBlocks } from "./stream-blocks";

describe("splitStreamBlocks", () => {
  it("keeps everything as the tail until a paragraph ends", () => {
    expect(splitStreamBlocks("Hello wor")).toEqual({ blocks: [], tail: "Hello wor" });
  });

  it("moves finished paragraphs into blocks", () => {
    expect(splitStreamBlocks("One.\n\nTwo.\n\nThr")).toEqual({ blocks: ["One.", "Two."], tail: "Thr" });
  });

  it("never splits inside a code fence", () => {
    const text = "Intro\n\n```ts\nconst a = 1;\n\nconst b = 2;\n```\n\nAfter";
    expect(splitStreamBlocks(text)).toEqual({
      blocks: ["Intro", "```ts\nconst a = 1;\n\nconst b = 2;\n```"],
      tail: "After",
    });
  });

  it("keeps an unclosed fence in the tail", () => {
    const text = "Intro\n\n```py\nx = 1\n\ny = 2";
    expect(splitStreamBlocks(text)).toEqual({ blocks: ["Intro"], tail: "```py\nx = 1\n\ny = 2" });
  });

  it("does not split before an indented continuation (it belongs to the list above)", () => {
    const text = "- item\n\n    more of the item\n\nNext";
    expect(splitStreamBlocks(text)).toEqual({ blocks: ["- item\n\n    more of the item"], tail: "Next" });
  });

  it("joins back to the original text", () => {
    const text = "# Title\n\nPara one.\n\n1. a\n2. b\n\n```\ncode\n\nmore\n```\n\nEnd of rep";
    const { blocks, tail } = splitStreamBlocks(text);
    expect([...blocks, tail].join("\n\n")).toBe(text);
  });
});
