import { useTerminalDimensions } from "@opentui/react";
import type { FileDiff, ToolResult } from "../types/index";
import { CodeBlock } from "./code-block";
import { filetypeFor } from "./filetype";
import { useSyntaxStyle } from "./syntax-style";
import type { Theme } from "./theme";
import { MAX_DIFF_ROWS, parsePatch, truncatePatch } from "./transcript-helpers";

/**
 * Rich transcript views extracted from app.tsx. Each view is self-contained:
 * theme, helpers and types only, so the main component no longer owns their
 * rendering details.
 */

/** Below this width a side by side diff leaves both halves too narrow to read. */
export const SPLIT_DIFF_MIN_WIDTH = 110;

export function DiffView({
  t,
  diff,
  expanded = false,
  paddingLeft = 5,
}: {
  t: Theme;
  diff: FileDiff;
  expanded?: boolean;
  paddingLeft?: number;
}) {
  const { width } = useTerminalDimensions();
  const syntaxStyle = useSyntaxStyle(t);
  const rows = parsePatch(diff.patch);
  if (rows.length === 0) return null;

  const overBudget = rows.length > MAX_DIFF_ROWS && !expanded;
  const shown = overBudget ? truncatePatch(diff.patch, MAX_DIFF_ROWS) : { patch: diff.patch, hidden: 0 };
  const split = width >= SPLIT_DIFF_MIN_WIDTH;

  return (
    <box paddingLeft={paddingLeft} marginTop={0} flexShrink={0}>
      <box flexDirection="column">
        {/* Header: path, then the two counts in their sign colours */}
        <box backgroundColor={t.diffHeader} paddingLeft={1} paddingRight={1}>
          <text>
            <span style={{ fg: t.diffHeaderFg }}>{diff.filePath}</span>
            <span style={{ fg: t.textDim }}>{"  "}</span>
            <span style={{ fg: t.diffSignRemoved }}>{diff.removals > 0 ? "-" : ""}</span>
            <span style={{ fg: t.diffRemovedFg }}>{diff.removals > 0 ? String(diff.removals) : ""}</span>
            <span style={{ fg: t.textDim }}>{diff.removals > 0 && diff.additions > 0 ? " " : ""}</span>
            <span style={{ fg: t.diffSignAdded }}>{diff.additions > 0 ? "+" : ""}</span>
            <span style={{ fg: t.diffAddedFg }}>{diff.additions > 0 ? String(diff.additions) : ""}</span>
          </text>
        </box>

        {/* Body: the renderer owns the sign column, line numbers and highlighting */}
        <diff
          diff={shown.patch}
          filetype={filetypeFor(diff.filePath)}
          flexShrink={0}
          fg={t.text}
          syntaxStyle={syntaxStyle}
          view={split ? "split" : "unified"}
          showLineNumbers={true}
          wrapMode="word"
          addedBg={t.diffAdded}
          removedBg={t.diffRemoved}
          contextBg={t.diffContext}
          addedContentBg={t.diffAddedContent}
          removedContentBg={t.diffRemovedContent}
          contextContentBg={t.diffContextContent}
          addedSignColor={t.diffSignAdded}
          removedSignColor={t.diffSignRemoved}
          lineNumberFg={t.diffLineNumber}
          lineNumberBg={t.diffContext}
          addedLineNumberBg={t.diffAddedLineNum}
          removedLineNumberBg={t.diffRemovedLineNum}
        />

        {shown.hidden > 0 && (
          <box backgroundColor={t.diffSeparator} paddingLeft={1}>
            <text fg={t.diffSeparatorFg}>
              {"⌃  "}
              {shown.hidden}
              {" more lines · "}
              <span style={{ fg: t.textDim }}>{"ctrl+e "}</span>
              {"expand"}
            </text>
          </box>
        )}
        {expanded && rows.length > MAX_DIFF_ROWS && (
          <box backgroundColor={t.diffSeparator} paddingLeft={1}>
            <text fg={t.diffSeparatorFg}>
              <span style={{ fg: t.textDim }}>{"ctrl+e "}</span>
              {"collapse"}
            </text>
          </box>
        )}
      </box>
    </box>
  );
}

const MAX_LSP_RESULT_LINES = 10;

export function LspResultView({
  t,
  operation,
  filePath,
  position,
  content,
}: {
  t: Theme;
  operation: string;
  filePath: string;
  position: string;
  content: string;
}) {
  const label = `${operation} ${filePath}${position}`;

  return (
    <box paddingLeft={5} marginTop={0} flexShrink={0}>
      <box flexDirection="column">
        <box backgroundColor={t.diffHeader} paddingLeft={1} paddingRight={1}>
          <text>
            <span style={{ fg: t.primary }}>{"lsp"}</span>
            <span style={{ fg: t.textDim }}>{" · "}</span>
            <span style={{ fg: t.diffHeaderFg }}>{label}</span>
          </text>
        </box>
        <box paddingLeft={1} paddingRight={1} flexShrink={0}>
          <CodeBlock t={t} content={content} filePath={filePath} maxLines={MAX_LSP_RESULT_LINES} />
        </box>
      </box>
    </box>
  );
}

export function LspDiagnosticsView({
  t,
  diagnostics,
}: {
  t: Theme;
  diagnostics: NonNullable<ToolResult["lspDiagnostics"]>;
}) {
  const files = diagnostics.slice(0, 3);
  return (
    <box paddingLeft={5} marginTop={1}>
      <box flexDirection="column">
        <box>
          <text fg={t.textMuted}>{"LSP diagnostics"}</text>
        </box>
        {files.map((entry) => (
          <box key={`${entry.serverId}:${entry.filePath}`} flexDirection="column">
            <text fg={t.textDim}>{`${entry.serverId} • ${entry.filePath}`}</text>
            {entry.diagnostics.slice(0, 5).map((diagnostic, index) => (
              <text
                // biome-ignore lint/suspicious/noArrayIndexKey: diagnostics may not include stable ids
                key={`${entry.serverId}:${entry.filePath}:${index}`}
                fg={diagnostic.severity === 1 ? t.diffRemovedFg : diagnostic.severity === 2 ? t.primary : t.textMuted}
              >
                {`${formatLspSeverity(diagnostic.severity)} ${diagnostic.range.start.line + 1}:${diagnostic.range.start.character + 1} ${diagnostic.message}`}
              </text>
            ))}
          </box>
        ))}
      </box>
    </box>
  );
}

function formatLspSeverity(severity?: number): string {
  switch (severity) {
    case 1:
      return "error";
    case 2:
      return "warning";
    case 3:
      return "info";
    case 4:
      return "hint";
    default:
      return "issue";
  }
}
