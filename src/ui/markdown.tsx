import {
  BoxRenderable,
  type MarkdownBlock,
  type MarkdownOptions,
  type Renderable,
  type RenderContext,
  TextRenderable,
} from "@opentui/core";
import { useRenderer } from "@opentui/react";
import { useMemo, useRef } from "react";
import { motionSupport } from "./motion/enabled";
import { FADE_MS, FadeInBoxRenderable } from "./motion/fade-box";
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

interface BlockCache {
  /** When each block first appeared (ms), so its fade keeps going when OpenTUI rebuilds the block. */
  firstSeen: Map<number, number>;
}

/**
 * Block structure on top of OpenTUI's default rendering:
 * - a level 1 or 2 heading gets an accent bar in front: `▍ Title`;
 * - a fenced code block sits on a raised panel with its language at the top right;
 * - while `fade` is on, each block fades in the first time it appears.
 *
 * OpenTUI owns what this returns: when a block changes it takes the default
 * renderable back out and destroys the wrapper, so every call builds fresh
 * wrappers around `defaultRender()` and nothing is cached but timestamps.
 */
function blockRenderer(ctx: RenderContext, t: Theme, fade: boolean, cache: BlockCache): MarkdownOptions["renderBlock"] {
  return (block: MarkdownBlock, context) => {
    const heading = block.kind === "heading" && (block.level ?? 3) <= 2;
    const code = block.kind === "code" && block.lang !== "math";
    const now = Date.now();
    const firstSeen = cache.firstSeen.get(block.index) ?? now;
    cache.firstSeen.set(block.index, firstSeen);
    const fadeElapsed = now - firstSeen;
    const fading = fade && fadeElapsed < FADE_MS;
    if (!heading && !code && !fading) return null;

    let shown: Renderable | null = context.defaultRender();
    if (!shown) return null;

    if (heading) {
      const row = new BoxRenderable(ctx, { flexDirection: "row", flexShrink: 0 });
      row.add(new TextRenderable(ctx, { content: "▍ ", fg: t.mdHeadingBar, flexShrink: 0 }));
      row.add(shown);
      shown = row;
    } else if (code) {
      const panel = new BoxRenderable(ctx, {
        flexDirection: "column",
        backgroundColor: t.mdCodeBlockBg,
        paddingLeft: 1,
        paddingRight: 1,
        flexShrink: 0,
      });
      if (block.lang) panel.add(new TextRenderable(ctx, { content: block.lang, fg: t.textDim, alignSelf: "flex-end" }));
      panel.add(shown);
      shown = panel;
    }

    if (!fading) return shown;
    const box = new FadeInBoxRenderable(ctx, { flexDirection: "column", flexShrink: 0, elapsed: fadeElapsed });
    box.add(shown);
    return box;
  };
}

export function Markdown({
  content,
  t,
  streaming = false,
  fade = false,
}: {
  content: string;
  t: Theme;
  /** More content is still coming: the last line shows as far as it is decided. */
  streaming?: boolean;
  /** Fade each block in as it first appears (the live reply only). */
  fade?: boolean;
}) {
  const renderer = useRenderer();
  const tables = useMemo(() => tableOptions(t), [t]);
  const syntaxStyle = useSyntaxStyle(t);
  const cache = useRef<BlockCache>({ firstSeen: new Map() });
  const canFade = fade && motionSupport().colorMotion;
  // A new renderBlock makes OpenTUI rebuild every block, so it changes only with the theme.
  const renderBlock = useMemo(() => {
    cache.current = { firstSeen: new Map() };
    return blockRenderer(renderer, t, canFade, cache.current);
  }, [renderer, t, canFade]);

  return (
    <markdown
      content={content}
      syntaxStyle={syntaxStyle}
      conceal={true}
      streaming={streaming}
      // @ts-expect-error MarkdownProps omits inherited Renderable.selectable; needed for TUI text selection
      selectable={true}
      tableOptions={tables}
      fg={t.text}
      renderBlock={renderBlock}
      flexShrink={0}
    />
  );
}

/**
 * The reply while it streams: one Markdown in streaming mode. OpenTUI keeps
 * finished blocks and re-parses only the unsettled tail, and each new block
 * fades in.
 */
export function StreamingMarkdown({ content, t }: { content: string; t: Theme }) {
  return <Markdown content={content} t={t} streaming={true} fade={true} />;
}
