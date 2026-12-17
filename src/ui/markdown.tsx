import { memo, useMemo } from "react";
import { splitStreamBlocks } from "./stream-blocks";
import { useSyntaxStyle } from "./syntax-style";
import type { Theme } from "./theme";

function tableOptions(t: Theme) {
  return {
    widthMode: "full" as const,
    columnFitter: "balanced" as const,
    wrapMode: "word" as const,
    cellPaddingX: 1,
    cellPaddingY: 0,
    borders: true,
    outerBorder: true,
    borderStyle: "rounded" as const,
    borderColor: t.border,
  };
}

export function Markdown({ content, t }: { content: string; t: Theme }) {
  const tables = useMemo(() => tableOptions(t), [t]);
  const syntaxStyle = useSyntaxStyle(t);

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
