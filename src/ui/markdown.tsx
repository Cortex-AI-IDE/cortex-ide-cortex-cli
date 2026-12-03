import { RGBA, SyntaxStyle } from "@opentui/core";
import { memo, useMemo } from "react";
import { splitStreamBlocks } from "./stream-blocks";
import type { Theme } from "./theme";

function buildSyntaxStyle(t: Theme): SyntaxStyle {
  return SyntaxStyle.fromStyles({
    default: { fg: RGBA.fromHex(t.text) },
    "markup.heading": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.heading.1": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.heading.2": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.heading.3": { fg: RGBA.fromHex(t.mdHeading), bold: true },
    "markup.bold": { fg: RGBA.fromHex(t.mdBold), bold: true },
    "markup.italic": { fg: RGBA.fromHex(t.mdItalic), italic: true },
    "markup.raw": { fg: RGBA.fromHex(t.mdCode) },
    "markup.link": { fg: RGBA.fromHex(t.mdLink), underline: true },
    "markup.link.label": { fg: RGBA.fromHex(t.mdLinkText) },
    "markup.list": { fg: RGBA.fromHex(t.mdListBullet) },
    "markup.quote": { fg: RGBA.fromHex(t.mdItalic), italic: true },
    "markup.separator": { fg: RGBA.fromHex(t.mdHr) },
    code: { fg: RGBA.fromHex(t.mdCodeBlockFg), bg: RGBA.fromHex(t.mdCodeBlockBg) },
    keyword: { fg: RGBA.fromHex(t.synKeyword) },
    string: { fg: RGBA.fromHex(t.synString) },
    function: { fg: RGBA.fromHex(t.synFunction) },
    number: { fg: RGBA.fromHex(t.synNumber) },
    comment: { fg: RGBA.fromHex(t.synComment), italic: true },
    type: { fg: RGBA.fromHex(t.synType) },
  });
}

function tableOptions(t: Theme) {
  return {
    widthMode: "full" as const,
    columnFitter: "balanced" as const,
    wrapMode: "word" as const,
    cellPadding: 1,
    borders: true,
    outerBorder: true,
    borderStyle: "rounded" as const,
    borderColor: t.border,
  };
}

export function Markdown({ content, t }: { content: string; t: Theme }) {
  const syntaxStyle = useMemo(() => buildSyntaxStyle(t), [t]);
  const tables = useMemo(() => tableOptions(t), [t]);

  return (
    <markdown
      content={content}
      syntaxStyle={syntaxStyle}
      conceal={true}
      // @ts-expect-error MarkdownProps omits inherited Renderable.selectable; needed for TUI text selection
      selectable={true}
      tableOptions={tables}
      flexShrink={0}
    />
  );
}

const MemoMarkdown = memo(Markdown);

/**
 * The reply while it streams: finished blocks render once each (memoised) and
 * only the paragraph being written is re-parsed per frame (splitStreamBlocks).
 */
export function StreamingMarkdown({ content, t }: { content: string; t: Theme }) {
  const { blocks, tail } = useMemo(() => splitStreamBlocks(content), [content]);
  return (
    <box flexDirection="column" gap={1} flexShrink={0}>
      {blocks.map((block, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: blocks only append, so an index names the same block every frame
        <MemoMarkdown key={i} content={block} t={t} />
      ))}
      {tail ? <Markdown content={tail} t={t} /> : null}
    </box>
  );
}
