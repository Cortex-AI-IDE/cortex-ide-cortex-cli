import type { KeyBinding, PasteEvent, TextareaRenderable } from "@opentui/core";
import { useTerminalDimensions } from "@opentui/react";
import type { getModelInfo } from "../llm/models";
import type { MODES, ModelInfo } from "../types/index";
import { CortexSpinner } from "./components/cortex-spinner";
import { SuggestionOverlay } from "./components/SuggestionOverlay.js";
import type { TypeaheadState } from "./hooks/useTypeahead.js";
import { THINKING_SPINNER } from "./spinners";
import type { Theme } from "./theme";

/**
 * Composer and status surface, extracted from app.tsx. The status row is a
 * separate bordered surface above the key-hint tabs (G12).
 */

export type ContextStats = {
  contextWindow: number;
  usedTokens: number;
  remainingTokens: number;
  ratioUsed: number;
  ratioRemaining: number;
  cacheHitRatio?: number | null;
};

export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

const KEY_HINTS_MIN_WIDTH = 100;

function ContextMeter({ t, stats }: { t: Theme; stats: ContextStats }) {
  return (
    <text>
      <span style={{ fg: t.textMuted }}>{`${Math.round(stats.ratioRemaining * 100)}%`}</span>
      <span style={{ fg: t.textDim }}>{` ${formatTokenCount(stats.remainingTokens)}`}</span>
      {stats.cacheHitRatio !== null && stats.cacheHitRatio !== undefined ? (
        <span style={{ fg: t.textDim }}>{` · ${Math.round(stats.cacheHitRatio * 100)}% cached`}</span>
      ) : null}
    </text>
  );
}

/**
 * The spinner goes in front of the mode label instead of replacing it. A
 * three-cell spinner in place of "Agent" made the prompt jump left and look
 * squashed for the whole turn.
 */
function PromptLoadingBoxes({ t, color, label }: { t: Theme; color: string; label: string }) {
  return (
    <text>
      <CortexSpinner kind={THINKING_SPINNER.kind} color={color} background={t.backgroundElement} />
      <span style={{ fg: color }}>
        <b>{` ${label}`}</b>
      </span>
    </text>
  );
}

function PromptModeLabel({
  t,
  modeInfo,
  isProcessing,
}: {
  t: Theme;
  modeInfo: (typeof MODES)[number];
  isProcessing: boolean;
}) {
  if (!isProcessing) {
    return (
      <text fg={modeInfo.color}>
        <b>{modeInfo.label}</b>
      </text>
    );
  }

  return <PromptLoadingBoxes t={t} color={modeInfo.color} label={modeInfo.label} />;
}

export function PromptBox({
  t,
  inputRef,
  isProcessing,
  waitingForAnswer = false,
  showModelPicker,
  showSkillsModal,
  showSandboxPicker,
  showSlashMenu,
  showPlanQuestions,
  showApiKeyModal,
  blockPrompt,
  onSubmit,
  onPaste,
  pasteBlocks: _pasteBlocks,
  modeInfo,
  model,
  modelInfo,
  contextStats,
  placeholder,
  queuedCount,
  queuedMessages,
  typeahead,
  keyBindings,
}: {
  t: Theme;
  inputRef: React.RefObject<TextareaRenderable | null>;
  isProcessing: boolean;
  /** A question card is open: the turn waits on the user, so nothing should look busy. */
  waitingForAnswer?: boolean;
  showModelPicker: boolean;
  showSkillsModal: boolean;
  showSandboxPicker: boolean;
  showSlashMenu: boolean;
  showPlanQuestions: boolean;
  showApiKeyModal: boolean;
  blockPrompt?: boolean;
  onSubmit: () => void;
  onPaste: (event: PasteEvent) => void;
  pasteBlocks: { id: number; content: string; lines: number }[];
  modeInfo: (typeof MODES)[number];
  model: string;
  modelInfo: ReturnType<typeof getModelInfo> | ModelInfo | null | undefined;
  contextStats?: ContextStats | null;
  placeholder?: string;
  queuedCount?: number;
  queuedMessages?: string[];
  typeahead?: TypeaheadState;
  keyBindings: KeyBinding[];
}) {
  const hasQueue = (queuedMessages?.length ?? 0) > 0;
  const showSuggestions = typeahead?.visible ?? false;
  // Below this width the key hints are dropped so the model name keeps its room.
  const showKeyHints = useTerminalDimensions().width >= KEY_HINTS_MIN_WIDTH;

  return (
    <box backgroundColor={t.backgroundPanel}>
      <box>
        {hasQueue && (
          <box
            paddingLeft={2}
            paddingRight={2}
            paddingTop={1}
            paddingBottom={1}
            backgroundColor={t.queueBg}
            flexShrink={0}
          >
            {queuedMessages!.map((msg, i) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: append-only queue of plain strings
              <text key={i} fg={t.text}>
                {"→ "}
                {msg}
              </text>
            ))}
            <box height={1} />
            <text>
              <span style={{ fg: t.primary }}>{"enter "}</span>
              <span style={{ fg: t.textMuted }}>{"send now"}</span>
              <span style={{ fg: t.textDim }}>{" · "}</span>
              <span style={{ fg: t.primary }}>{"↑ "}</span>
              <span style={{ fg: t.textMuted }}>{"edit"}</span>
              <span style={{ fg: t.textDim }}>{" · "}</span>
              <span style={{ fg: t.primary }}>{"esc "}</span>
              <span style={{ fg: t.textMuted }}>{"cancel"}</span>
            </text>
          </box>
        )}
        {showSuggestions && typeahead && (
          <SuggestionOverlay t={t} suggestions={typeahead.suggestions} selectedIndex={typeahead.selectedIndex} />
        )}
        <box
          paddingLeft={2}
          paddingRight={2}
          paddingTop={1}
          paddingBottom={1}
          backgroundColor={t.backgroundElement}
          flexDirection="row"
          gap={2}
          alignItems="flex-start"
          flexShrink={0}
        >
          <PromptModeLabel t={t} modeInfo={modeInfo} isProcessing={isProcessing && !waitingForAnswer} />
          <box flexGrow={1}>
            <textarea
              ref={inputRef}
              focused={
                !showModelPicker &&
                !showSkillsModal &&
                !showSandboxPicker &&
                !showSlashMenu &&
                !showPlanQuestions &&
                !showApiKeyModal &&
                !blockPrompt
              }
              placeholder={
                waitingForAnswer
                  ? "Answer the question above · esc to skip it"
                  : isProcessing
                    ? "Queue a follow-up... (esc to interrupt)"
                    : placeholder || "Message Cortex..."
              }
              textColor={t.text}
              backgroundColor={t.backgroundElement}
              placeholderColor={t.textMuted}
              minHeight={1}
              maxHeight={10}
              wrapMode="word"
              keyBindings={keyBindings}
              onSubmit={onSubmit as unknown as () => void}
              onPaste={onPaste as unknown as (event: PasteEvent) => void}
            />
          </box>
        </box>
      </box>
      {/* Status surface: model and context, separated from the composer tabs. */}
      <box
        flexDirection="row"
        justifyContent="space-between"
        alignItems="center"
        gap={2}
        paddingLeft={2}
        paddingRight={2}
        // One row of text plus the bottom rule; at height 1 the text was drawn over the rule.
        height={2}
        flexShrink={0}
        border={["bottom"]}
        borderColor={t.diffSeparator}
      >
        <box flexDirection="row" gap={1} alignItems="center" height={1} flexShrink={0}>
          {/* A Signal dot while a turn is live; a blank of the same width otherwise, so nothing shifts. */}
          <text fg={t.textDim}>
            {"status "}
            <span style={{ fg: t.subagentAccent }}>{isProcessing ? "●" : " "}</span>
          </text>
          <text fg={t.text}>{modelInfo?.name || model}</text>
          {contextStats ? <ContextMeter t={t} stats={contextStats} /> : null}
        </box>
        {/* The hints give way first: they shrink and clip rather than run into the model name. */}
        <box flexDirection="row" gap={1} alignItems="center" height={1} flexShrink={1} minWidth={0} overflow="hidden">
          {waitingForAnswer ? null : isProcessing ? (
            <box flexDirection="row" gap={1}>
              <text fg={t.text}>
                {"enter "}
                <span style={{ fg: t.textMuted }}>{"queue"}</span>
              </text>
              <text fg={t.text}>
                {"esc "}
                <span style={{ fg: t.textMuted }}>{(queuedCount ?? 0) > 0 ? "clear queue" : "interrupt"}</span>
              </text>
            </box>
          ) : showSuggestions ? (
            <box flexDirection="row" gap={1}>
              <text fg={t.text}>
                {"tab "}
                <span style={{ fg: t.textMuted }}>{"accept"}</span>
              </text>
              <text fg={t.text}>
                {"↑↓ "}
                <span style={{ fg: t.textMuted }}>{"navigate"}</span>
              </text>
              <text fg={t.text}>
                {"esc "}
                <span style={{ fg: t.textMuted }}>{"dismiss"}</span>
              </text>
            </box>
          ) : !showKeyHints ? null : (
            <>
              <text fg={t.textDim}>{"keys "}</text>
              <text fg={t.text}>
                {"@ "}
                <span style={{ fg: t.textMuted }}>{"files"}</span>
              </text>
              <text fg={t.text}>
                {"shift+enter "}
                <span style={{ fg: t.textMuted }}>{"new line"}</span>
              </text>
              <text fg={t.text}>
                {"tab "}
                <span style={{ fg: t.textMuted }}>{"modes"}</span>
              </text>
            </>
          )}
        </box>
      </box>
    </box>
  );
}
