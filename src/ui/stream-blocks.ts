/**
 * Split a reply that is still streaming into finished Markdown blocks and the
 * part still being written.
 *
 * Rendering the whole reply as one Markdown component re-parsed every earlier
 * paragraph on every frame, so a long answer got slower as it grew. Finished
 * blocks never change, so each is rendered once (memoised) and only the tail
 * is re-parsed. A block ends at a blank line, never inside a ``` fence, and
 * never before an indented line (a list item's continuation).
 */
export function splitStreamBlocks(text: string): { blocks: string[]; tail: string } {
  const blocks: string[] = [];
  let start = 0;
  let inFence = false;
  let lineStart = 0;

  for (let i = 0; i <= text.length; i++) {
    if (i < text.length && text[i] !== "\n") continue;
    const line = text.slice(lineStart, i);
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    // A blank line: text[i] is the "\n" ending an empty line, preceded by "\n".
    const blank = i < text.length && line === "" && lineStart > start;
    if (blank && !inFence) {
      const next = text[i + 1];
      if (next !== undefined && next !== " " && next !== "\t" && next !== "\n") {
        blocks.push(text.slice(start, lineStart - 1));
        start = i + 1;
      }
    }
    lineStart = i + 1;
  }
  return { blocks, tail: text.slice(start) };
}
