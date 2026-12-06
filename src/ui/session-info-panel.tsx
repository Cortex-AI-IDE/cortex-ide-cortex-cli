import type { SessionInfoLine, SessionInfoModel } from "./session-info";
import type { Theme } from "./theme";

/**
 * Right-hand session info panel, matching opencode's session panel purpose:
 * live session state (context, cost, LSP) and a cwd/branch/version footer.
 * Pure rendering only; the view model is built in session-info.ts.
 */

export const SESSION_INFO_WIDTH = 32;

function InfoLines({ t, lines }: { t: Theme; lines: SessionInfoLine[] }) {
  return (
    <box flexDirection="column" gap={0}>
      {lines.map((line) => (
        <text key={`${line.label}:${line.value}`} fg={line.label ? t.text : t.textMuted}>
          {line.label ? `${line.label} ${line.value}` : line.value}
        </text>
      ))}
    </box>
  );
}

export function SessionInfoPanel({ t, model }: { t: Theme; model: SessionInfoModel }) {
  return (
    <box
      width={SESSION_INFO_WIDTH}
      flexShrink={0}
      border={["left"]}
      borderColor={t.diffSeparator}
      paddingLeft={2}
      paddingRight={1}
      paddingTop={1}
      paddingBottom={1}
      flexDirection="column"
    >
      <box flexShrink={0} paddingBottom={1}>
        <text fg={t.text}>
          <b>{model.title}</b>
        </text>
      </box>

      <box flexShrink={0} paddingBottom={1}>
        <InfoLines t={t} lines={model.context} />
      </box>

      {model.lsp.length > 0 ? (
        <box flexShrink={0} paddingBottom={1}>
          <InfoLines t={t} lines={model.lsp} />
        </box>
      ) : null}

      {model.skills.length > 0 ? (
        <box flexShrink={0} paddingBottom={1}>
          <InfoLines t={t} lines={model.skills} />
        </box>
      ) : null}

      {model.mcp.length > 0 ? (
        <box flexShrink={0} paddingBottom={1}>
          <InfoLines t={t} lines={model.mcp} />
        </box>
      ) : null}

      <box flexGrow={1} minHeight={0} />

      <box flexShrink={0} flexDirection="column" gap={0}>
        <InfoLines t={t} lines={model.footer} />
        <text fg={t.textDim}>{"ctrl+b hide"}</text>
      </box>
    </box>
  );
}
