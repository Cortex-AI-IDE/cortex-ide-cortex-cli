import { cleanToolOutput } from "./ansi";
import { filetypeFor } from "./filetype";
import { syntaxStyleFor } from "./syntax-style";
import type { Theme } from "./theme";

/**
 * Highlighted, line numbered code. One component for every place the
 * transcript shows a file body, so a TypeScript file looks the same whether it
 * arrived through a read, an LSP response or a write.
 */

/** Preview height before the block asks for ctrl+e. */
export const CODE_PREVIEW_LINES = 12;

/** Room for four digits, so a 4,000 line file does not shift its content. */
const LINE_NUMBER_MIN_WIDTH = 4;

export function CodeBlock({
  t,
  content,
  filePath,
  expanded = false,
  maxLines = CODE_PREVIEW_LINES,
}: {
  t: Theme;
  content: string;
  filePath: string;
  expanded?: boolean;
  maxLines?: number;
}) {
  const lines = cleanToolOutput(content).split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  if (lines.length === 0) return null;

  const truncated = !expanded && lines.length > maxLines;
  const visible = truncated ? lines.slice(0, maxLines) : lines;
  const hidden = lines.length - visible.length;

  return (
    <box flexDirection="column" flexShrink={0}>
      <line-number fg={t.diffLineNumber} minWidth={LINE_NUMBER_MIN_WIDTH} paddingRight={1} flexShrink={0}>
        <code
          content={visible.join("\n")}
          filetype={filetypeFor(filePath)}
          syntaxStyle={syntaxStyleFor(t)}
          conceal={false}
        />
      </line-number>
      {truncated && (
        <text fg={t.textDim}>
          {"⌃  "}
          <span style={{ fg: t.textMuted }}>{`${hidden} more lines · ctrl+e expand`}</span>
        </text>
      )}
    </box>
  );
}
