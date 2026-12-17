import type { KeyBinding, KeyEvent, ScrollBoxRenderable, TextareaRenderable } from "@opentui/core";
import { decodePasteBytes, type PasteEvent, parseKeypress } from "@opentui/core";
import { useKeyboard, useRenderer, useTerminalDimensions } from "@opentui/react";
import { execFileSync } from "child_process";
import os from "os";
import path from "path";
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import packageJson from "../../package.json";
import { loadSession } from "../account/auth-store";
import { getMe } from "../account/client";
import { describeAccount, loginWithBrowser, logout } from "../account/login";
import { resetSubscriptionCache } from "../account/subscription";
import { Agent } from "../agent/agent";
import { getEffectiveReasoningEffort, getSupportedReasoningEfforts, normalizeModelId } from "../llm/models";
import { BROWSER_MODES, type BrowserMode, browserMode, chromeStatus, setBrowserMode } from "../mcp/ai-browser";
import { POPULAR_MCP_CATALOG } from "../mcp/catalog";
import { parseEnvLines, parseHeaderLines } from "../mcp/parse-headers";
import { toMcpServerId, validateMcpServerConfig } from "../mcp/validate";
import { readProjectMemory } from "../memory/project-memory";
import { getAnyModelInfo, getModelGroups, modelsForProvider, onCatalogChange } from "../providers/catalog";
import { getDynamicProvider, onDynamicProvidersChange, parseDynamicModelId } from "../providers/dynamic";
import { getKeyProviders, type KeyProviderRow, keyProvidersFor } from "../providers/key-providers";
import { PROVIDER_REGISTRY, type ProviderId } from "../providers/registry";
import { loadActiveSkillNames, toggleSkill } from "../skills/state";
import { createSlackBridge, type SlackBridgeHandle, type SlackBridgeStatus } from "../slack/bridge";
import { isSlackAppToken, isSlackBotToken } from "../slack/config";
import {
  createPairingCode as createSlackPairingCode,
  currentPairingCode as currentSlackPairingCode,
  unpairAll as unpairAllSlack,
} from "../slack/pairing";
import { listSessionUsage, type RecentProject } from "../storage/index";
import { createTelegramBridge, type TelegramBridgeHandle, type TelegramBridgeStatus } from "../telegram/bridge";
import { formatRunMessage, type RunEvent, shouldNotify } from "../telegram/notify";
import { createPairingCode, currentPairingCode, unpairAll } from "../telegram/pairing";
import { createTurnCoordinator } from "../telegram/turn-coordinator";
import type { ScheduleDaemonStatus, StoredSchedule } from "../tools/schedule";
import { hasUnfinishedTodos, loadTodos, remainingTodos, type TodoItem, todosFromToolArgs } from "../tools/todos";
import type {
  AgentMode,
  ChatEntry,
  ModelInfo,
  Plan,
  PlanQuestion,
  ReasoningEffort,
  SessionSnapshot,
  SubagentStatus,
  ToolCall,
  ToolResult,
} from "../types/index";
import { MODES } from "../types/index";
import { processAtMentions } from "../utils/at-mentions.js";
import { openInEditor } from "../utils/editor";
import { FileIndex } from "../utils/file-index.js";
import { copyTextToHostClipboard, readTextFromHostClipboard } from "../utils/host-clipboard";
import { openMediaFile } from "../utils/open-media";
import {
  imageFromBytes,
  imageFromText,
  type PastedImage,
  readImageFromHostClipboard,
  savePastedImage,
} from "../utils/pasted-image";
import { getPerfTrace } from "../utils/perf-trace";
import {
  type CustomSubagentConfig,
  cleanApiKey,
  getApiKey,
  getCurrentLspSettings,
  getCurrentModel,
  getModelApiKey,
  getProviderId,
  getSlackAppToken,
  getSlackBotToken,
  getTelegramBotToken,
  isReservedSubagentName,
  loadColorTheme,
  loadMcpServers,
  loadProjectSettings,
  loadUserSettings,
  loadValidSubAgents,
  type McpRemoteTransport,
  type McpServerConfig,
  resolveSlackNotifySettings,
  resolveTelegramNotifySettings,
  type SandboxMode,
  type SandboxSettings,
  saveColorTheme,
  saveDynamicKey,
  saveMcpServers,
  saveModelSelection,
  saveProjectSettings,
  saveProviderApiKey,
  saveRecapsEnabled,
  saveUserSettings,
  slackConfigured,
} from "../utils/settings";
import { acquireRemoteLock } from "../utils/shared-state";
import { buildSkillInjectionPrompt, discoverSkills, resolveSkill } from "../utils/skills";
import { formatSubagentName } from "../utils/subagent-display";
import { checkForUpdate, runSelfUpdate, type UpdateNotice } from "../utils/update-check";
import { isShuruSandboxSupported } from "../utils/workspace-trust";
import { buildVerifyPrompt } from "../verify/entrypoint";
import {
  buildSubagentBrowseRows,
  SUBAGENT_EDITOR_FIELDS,
  type SubagentEditorField,
  SubagentEditorModal,
  SubagentsBrowserModal,
} from "./agents-modal";
import { cleanToolOutput } from "./ansi";
import { CodeBlock } from "./code-block";
import { BtwOverlay, type BtwState } from "./components/btw-overlay.js";
import { CortexSpinner } from "./components/cortex-spinner";
import { formatTokenCount, PromptBox } from "./composer";
import { keepTail, splitCommandOutput } from "./diff-detect";
import { isBinaryPaste, sanitizePastedFieldText } from "./field-paste";
import { pasteHandlerFor } from "./field-paste-handler";
import { createFrameBatcher, STREAM_FRAME_MIN_MS, STREAM_FRAME_MS } from "./frame-batcher";
import { useTypeahead } from "./hooks/useTypeahead.js";
import {
  API_KEY_PLACEHOLDERS,
  INTRO_MARK,
  INTRO_SETUP_HINT,
  INTRO_SHORTCUTS,
  INTRO_TAGLINE,
  INTRO_WORDMARK,
} from "./intro";
import { Markdown, StreamingMarkdown } from "./markdown";
import { buildMcpBrowseRows, McpBrowserModal, McpEditorModal } from "./mcp-modal";
import { createEmptyMcpEditorDraft, type McpEditorDraft, type McpEditorField } from "./mcp-modal-types";
import { ShimmerText } from "./motion/effects";
import { Railed } from "./motion/rail";
import { anchorRowIndex, buildTurnAnchors, findInRows, nextMatchIndex } from "./navigation";
import { classifyOutput, type OutputTone, toneIsWorthIt } from "./output-tone";
import {
  askToPlanQuestions,
  formatPlanAnswers,
  formatQuestionAnswers,
  initialPlanQuestionsState,
  PlanQuestionsPanel,
  type PlanQuestionsState,
  PlanView,
} from "./plan";
import { buildProjectPickerRows, normalizePastedPath, type ProjectPickerRow } from "./project-picker";
import { appendTag, buildTaggedPrompt, isTagsOnly, mcpTag, parsePromptTags, skillTag, tagPrefix } from "./prompt-tags";
import {
  formatTurnStats,
  type RailRole,
  railRoles,
  reduceRows,
  rowGap,
  summarizeCounts,
  type TranscriptRowModel,
  type Verbosity,
} from "./rows";
import { buildScheduleBrowseRows, ScheduleBrowserModal } from "./schedule-modal";
import { buildSessionInfo, extractMcpServerNames } from "./session-info";
import { SessionInfoPanel } from "./session-info-panel";
import { SkillsModal } from "./skills-modal";
import { openSkillsPicker, toggleSkillsPickerRow } from "./skills-picker";
import { buildSkillPreview, buildSkillRows, formatSkillDetail } from "./skills-rows";
import { buildSlackPanelRows, describeSlackStatus, slackPanelPatch } from "./slack-panel";
import {
  composeSlashMenuItems,
  fitText,
  formatSlashHelp,
  MCP_MENU_ITEM_PREFIX,
  paletteContentHeight,
  parseProjectCommand,
  parseSkillCommand,
  parseSkillsCommand,
  SKILL_MENU_ITEM_PREFIX,
  SLASH_MENU_ITEMS,
  type SlashMenuItem,
  slashMenuRowLines,
  slashMenuRows,
} from "./slash-menu";
import { spinnerForTool, THINKING_SPINNER } from "./spinners";
import { createStreamFragment } from "./stream-fragments";
import { buildTelegramPanelRows, describeBridgeStatus, telegramPanelPatch } from "./telegram-panel";
import {
  buildAssistantEntry,
  buildToolResultEntry,
  buildUserEntry,
  decorateTelegramEntries,
  getTelegramSourceLabel,
  getUnflushedTelegramAssistantContent,
  replaceTurnEntries,
} from "./telegram-turn-ui";
import { getCompactTuiSelectionText } from "./terminal-selection-text";
import { DEFAULT_THEME_ID, isKnownThemeId, modeColor, resolveTheme, THEME_OPTIONS, type Theme } from "./theme";
import { AskAnswersView, TodoPanel, TodoUpdateLine } from "./todo-panel";
import {
  bodyLineCount,
  compactTaskLabel,
  diffIsExpandable,
  reasoningLineCount,
  reasoningSummary,
  TOOL_OUTPUT_COLLAPSED_LINES,
  toolArgs,
  toolGlyph,
  toolLabel,
  toolOutputBody,
  toolOutputIsExpandable,
  toolRailTone,
  toolResultCount,
  truncateBlock,
  truncateLine,
  tryParseArg,
  withCount,
} from "./transcript-helpers";
import { DiffView, LspDiagnosticsView, LspResultView } from "./transcript-views";
import "./motion/eased-box";
import { scrimColor, scrollbarStyle } from "./surfaces";

type PasteBlock = { id: number; content: string; lines: number; isImage?: boolean };
type FileMentionBlock = { id: number; path: string };
type QueuedMessage = { text: string; displayText: string };

function getPasteBlockToken(block: Pick<PasteBlock, "id" | "lines" | "isImage">): string {
  if (block.isImage) {
    return `[Image #${block.id}]`;
  }
  return `[Pasted #${block.id} ${block.lines}+ lines]`;
}

function getFileMentionToken(block: FileMentionBlock): string {
  const name = block.path.split("/").pop() || block.path;
  return `[File: ${name}]`;
}

/**
 * Home screen identity, draft C "Wordmark only" (.cortex/shots/home-drafts.html):
 * one glyph and the letter-spaced wordmark, a blank row, then the tagline,
 * centred. Three rows, no ASCII art.
 */
function HomeLockup({ t }: { t: Theme }) {
  return (
    <box flexDirection="column" alignItems="center">
      <text fg={t.primary}>
        <b>{`${INTRO_MARK}  ${INTRO_WORDMARK}`}</b>
      </text>
      <text> </text>
      <text fg={t.textMuted}>{INTRO_TAGLINE}</text>
    </box>
  );
}

/** Below this width the session panel stays hidden unless the user asks for it. */
const SESSION_PANEL_MIN_WIDTH = 110;

const SPLIT = {
  topLeft: "",
  bottomLeft: "",
  vertical: "┃",
  topRight: "",
  bottomRight: "",
  horizontal: " ",
  bottomT: "",
  topT: "",
  cross: "",
  leftT: "",
  rightT: "",
};
const _SPLIT_END = { ...SPLIT, bottomLeft: "╹" };
const _EMPTY = {
  topLeft: "",
  bottomLeft: "",
  vertical: "",
  topRight: "",
  bottomRight: "",
  horizontal: " ",
  bottomT: "",
  topT: "",
  cross: "",
  leftT: "",
  rightT: "",
};
const _LINE = {
  topLeft: "━",
  bottomLeft: "━",
  vertical: "",
  topRight: "━",
  bottomRight: "━",
  horizontal: "━",
  bottomT: "━",
  topT: "━",
  cross: "━",
  leftT: "━",
  rightT: "━",
};

const REVIEW_PROMPT = `Review all current changes in this repository. Follow these steps:

1. Run \`git status\` to see which files have been modified, staged, or are untracked.
2. Run \`git diff\` to see unstaged changes and \`git diff --cached\` to see staged changes.
3. If there are no changes at all, say so and stop.
4. Read any changed files in full if needed for context.

Then produce a **Review Report** in this exact structure:

## Summary
One paragraph overview of what changed and why (inferred from the diff).

## Files Changed
For each changed file, list the filename and a brief description of the change.

## Issues Found
List any bugs, logic errors, security concerns, missing error handling, or correctness problems. If none, say "No issues found."

## Suggestions
Code quality, naming, performance, and best-practice improvements. If none, say "No suggestions."

## Risk Assessment
Rate the overall risk of these changes as **Low**, **Medium**, or **High** with a short justification.`;

const COMMIT_PUSH_PROMPT = `Create a git commit for the current repository changes and push the current branch to its remote.

Before committing, inspect the current branch. If it is not already a feature branch, create and switch to a new feature branch with a descriptive name based on the changes.

Follow the repository's commit workflow and safety checks. Inspect the current changes, stage any relevant untracked files, create an appropriate commit message, and push the branch if a commit was created. If there is nothing to commit, say so and stop.`;

const COMMIT_PR_PROMPT = `Create a git commit for the current repository changes and open a pull request for the current branch.

Before committing, inspect the current branch. If it is not already a feature branch, create and switch to a new feature branch with a descriptive name based on the changes.

Follow the repository's commit and pull request workflows. Inspect the current changes, stage any relevant untracked files, create an appropriate commit, push the branch if needed, then open a pull request with a concise summary and test plan. Return the pull request URL. If there is nothing to commit or open in a pull request, explain why and stop.`;

const BUILTIN_TYPED_SLASH_COMMANDS = new Set([
  "/telegram",
  "/slack",
  "/login",
  "/signin",
  "/logout",
  "/signout",
  "/account",
  "/clear",
  "/model",
  "/models",
  "/sandbox",
  "/browser",
  "/recap",
  "/recaps",
  "/memory",
  "/mem",
  "/skills",
  "/skill",
  "/remote-control",
  "/mcp",
  "/mcps",
  "/agents",
  "/agent",
  "/schedule",
  "/schedules",
  "/quit",
  "/exit",
  "/q",
  "/review",
  "/verify",
  "/commit-push",
  "/commit-pr",
  "/project",
  "/projects",
  "/cd",
  "/btw",
  "/key",
  "/api-key",
  "/apikey",
  "/provider",
  "/providers",
  "/help",
]);

interface SandboxRow {
  key: string;
  label: string;
  type: "toggle" | "text";
  placeholder?: string;
  getDisplay: (mode: SandboxMode, s: SandboxSettings) => string;
  getOptions?: () => string[];
  apply: (mode: SandboxMode, s: SandboxSettings, value: string) => { mode?: SandboxMode; settings?: SandboxSettings };
}

const SANDBOX_ROWS: SandboxRow[] = [
  {
    key: "mode",
    label: "Mode",
    type: "toggle",
    getDisplay: (mode) => (mode === "shuru" ? "Shuru" : "Off"),
    // Shuru runs only on macOS/Apple Silicon; offering it elsewhere breaks Bash.
    getOptions: () => (isShuruSandboxSupported() ? ["Off", "Shuru"] : ["Off"]),
    apply: (_mode, _s, value) => ({ mode: value === "Shuru" ? "shuru" : "off" }),
  },
  {
    key: "allowNet",
    label: "Network",
    type: "toggle",
    getDisplay: (_m, s) => (s.allowNet ? "On" : "Off"),
    getOptions: () => ["Off", "On"],
    apply: (_m, _s, value) => ({ settings: { allowNet: value === "On" } }),
  },
  {
    key: "allowedHosts",
    label: "Allowed hosts",
    type: "text",
    placeholder: "api.openai.com, registry.npmjs.org",
    getDisplay: (_m, s) => s.allowedHosts?.join(", ") || "(unrestricted)",
    apply: (_m, _s, value) => ({
      settings: {
        allowedHosts: value
          ? value
              .split(",")
              .map((h) => h.trim())
              .filter(Boolean)
          : undefined,
      },
    }),
  },
  {
    key: "ports",
    label: "Port forwards",
    type: "text",
    placeholder: "8080:80, 8443:443",
    getDisplay: (_m, s) => s.ports?.join(", ") || "(none)",
    apply: (_m, _s, value) => ({
      settings: {
        ports: value
          ? value
              .split(",")
              .map((p) => p.trim())
              .filter(Boolean)
          : undefined,
      },
    }),
  },
  {
    key: "cpus",
    label: "CPUs",
    type: "text",
    placeholder: "e.g. 4",
    getDisplay: (_m, s) => (s.cpus ? String(s.cpus) : "(default)"),
    apply: (_m, _s, value) => ({ settings: { cpus: value ? parseInt(value, 10) || undefined : undefined } }),
  },
  {
    key: "memory",
    label: "Memory (MB)",
    type: "text",
    placeholder: "e.g. 4096",
    getDisplay: (_m, s) => (s.memory ? String(s.memory) : "(default)"),
    apply: (_m, _s, value) => ({ settings: { memory: value ? parseInt(value, 10) || undefined : undefined } }),
  },
  {
    key: "diskSize",
    label: "Disk size (MB)",
    type: "text",
    placeholder: "e.g. 8192",
    getDisplay: (_m, s) => (s.diskSize ? String(s.diskSize) : "(default)"),
    apply: (_m, _s, value) => ({ settings: { diskSize: value ? parseInt(value, 10) || undefined : undefined } }),
  },
  {
    key: "from",
    label: "Checkpoint",
    type: "text",
    placeholder: "checkpoint name",
    getDisplay: (_m, s) => s.from || "(none)",
    apply: (_m, _s, value) => ({ settings: { from: value || undefined } }),
  },
];

function getSandboxVisibleRows(mode: SandboxMode): SandboxRow[] {
  return mode === "shuru" ? SANDBOX_ROWS : SANDBOX_ROWS.slice(0, 1);
}

const RECAP_OPTIONS = ["Off", "On"] as const;

function formatRecapsEnabled(enabled: boolean): (typeof RECAP_OPTIONS)[number] {
  return enabled ? "On" : "Off";
}

function parseCustomSubagentSlashCommand(
  cmd: string,
  subagents: CustomSubagentConfig[],
): { agentName: string; prompt: string } | null {
  const trimmed = cmd.trim();
  if (!trimmed.startsWith("/")) return null;

  const body = trimmed.slice(1).trim();
  if (!body) return null;

  const commandToken = body.split(/\s+/, 1)[0]?.toLowerCase();
  if (commandToken && BUILTIN_TYPED_SLASH_COMMANDS.has(`/${commandToken}`)) {
    return null;
  }

  const lowerBody = body.toLowerCase();
  const sortedSubagents = [...subagents].sort((a, b) => b.name.length - a.name.length);
  const match = sortedSubagents.find((item) => {
    const lowerName = item.name.trim().toLowerCase();
    return lowerBody === lowerName || lowerBody.startsWith(`${lowerName} `);
  });
  if (!match) return null;

  return {
    agentName: match.name,
    prompt: body.slice(match.name.length).trim(),
  };
}

function buildCustomSubagentSlashPrompt(agentName: string, prompt: string): string {
  return `Use the custom sub-agent "${agentName}" for this task.

Delegate the work with the \`task\` tool using:
- \`agent\`: "${agentName}"
- \`description\`: a short summary of the work
- \`prompt\`: a detailed prompt based on the user's request

User request:
${prompt}`;
}

const CONNECT_CHANNELS: { id: string; label: string; description: string }[] = [
  { id: "telegram", label: "Telegram", description: "Chat with Cortex from Telegram" },
  { id: "slack", label: "Slack", description: "Chat with Cortex from a Slack DM" },
];

const MCP_REMOTE_FIELDS: McpEditorField[] = ["transport", "label", "url", "headers", "env"];
const MCP_STDIO_FIELDS: McpEditorField[] = ["transport", "label", "command", "args", "cwd", "env"];

/** MCP editor fields that hold one line, so a paste keeps only its first line. */
const MCP_SINGLE_LINE_FIELDS: ReadonlySet<McpEditorField> = new Set<McpEditorField>(["label", "url", "command", "cwd"]);

/** The same for the sub-agent editor. */
const SUBAGENT_SINGLE_LINE_FIELDS: ReadonlySet<SubagentEditorField> = new Set<SubagentEditorField>(["name"]);

/**
 * Insert the system clipboard into a modal text field.
 *
 * Many terminals send Ctrl+V as a plain key instead of a bracketed paste, so
 * each modal handles it itself. Returns false and reports the shared hint when
 * the clipboard is empty or the field is not a text area.
 */
function insertClipboardText(
  target: TextareaRenderable | null,
  singleLine: boolean,
  reportError: (message: string) => void,
): boolean {
  const text = sanitizePastedFieldText(readTextFromHostClipboard() ?? "", { singleLine });
  if (!target || !text) {
    reportError(CLIPBOARD_READ_HINT);
    return false;
  }
  target.insertText(text);
  return true;
}

export interface AppStartupConfig {
  apiKey: string | undefined;
  baseURL: string;
  model: string;
  sandboxMode: SandboxMode;
  sandboxSettings: SandboxSettings;
  maxToolRounds: number;
  version: string;
}

interface AppProps {
  agent: Agent;
  startupConfig: AppStartupConfig;
  initialMessage?: string;
  onExit?: () => void;
}

interface ActiveTurnState {
  kind: "local" | "telegram" | "slack";
  agent: Agent;
  modeColor?: string;
  remoteKey?: string;
  sourceLabel?: string;
  /** Telegram ids are numbers; Slack ids are strings. */
  userId?: number | string;
  latestAssistantText: string;
  flushedAssistantChars: number;
}

const CLI_VERSION = packageJson.version;

/** Current git branch for the session info panel. Never throws, and never shells out when git is missing. */
function readGitBranch(cwd: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 500,
    });
    const branch = out.trim();
    return branch && branch !== "HEAD" ? branch : null;
  } catch {
    return null;
  }
}

export function App({ agent, startupConfig, initialMessage, onExit }: AppProps) {
  const [themeId, setThemeId] = useState<string>(() => {
    const saved = loadColorTheme();
    return isKnownThemeId(saved) ? saved : DEFAULT_THEME_ID;
  });
  const [showThemePicker, setShowThemePicker] = useState(false);
  const [themePickerIndex, setThemePickerIndex] = useState(0);
  // While the picker is open the highlighted theme is shown live; Esc goes back.
  const t = useMemo(
    () => resolveTheme(showThemePicker ? THEME_OPTIONS[themePickerIndex]?.id : themeId),
    [showThemePicker, themePickerIndex, themeId],
  );
  const renderer = useRenderer();
  const initialHasApiKey = agent.hasApiKey();
  const [hasApiKey, setHasApiKey] = useState(initialHasApiKey);
  const [messages, setMessages] = useState<ChatEntry[]>(() => agent.getChatEntries());
  const [streamContent, setStreamContent] = useState("");
  const [streamReasoning, setStreamReasoning] = useState("");
  const [isProcessing, setIsProcessing] = useState(false);
  // When the last turn finished (processing went from on to off), for the rail's completion pulse.
  const [turnEndedAt, setTurnEndedAt] = useState(0);
  const wasProcessingRef = useRef(false);
  useEffect(() => {
    if (wasProcessingRef.current && !isProcessing) setTurnEndedAt(Date.now());
    wasProcessingRef.current = isProcessing;
  }, [isProcessing]);
  const [liveTurnSourceLabel, setLiveTurnSourceLabel] = useState<string | null>(null);
  const [model, setModel] = useState(agent.getModel());
  const [sandboxMode, setSandboxModeState] = useState<SandboxMode>(agent.getSandboxMode());
  const [mode, setModeState] = useState<AgentMode>(agent.getMode());
  const [showModelPicker, setShowModelPicker] = useState(false);
  const [modelPickerIndex, setModelPickerIndex] = useState(0);
  const [showSkillsModal, setShowSkillsModal] = useState(false);
  const [skillsModalIndex, setSkillsModalIndex] = useState(0);
  const [skillsSearchQuery, setSkillsSearchQuery] = useState("");
  const [skillsNotice, setSkillsNotice] = useState<string | null>(null);
  /** The footer message outlives one keystroke; this clears it. */
  const skillsNoticeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** Mirrors skills-state.json so toggling a row redraws without a disk read per keystroke. */
  const [activeSkills, setActiveSkills] = useState<string[]>(() => loadActiveSkillNames());
  /** Rebuilt only when the search or the active set changes; discoverSkills walks the disk. */
  const skillsRows = useMemo(
    () => buildSkillRows(discoverSkills(agent.getCwd()), skillsSearchQuery, activeSkills),
    [agent, skillsSearchQuery, activeSkills],
  );
  /** The highlighted row's body, read on demand and capped, so a 400-line skill stays cheap. */
  const skillsPreview = useMemo(() => {
    const row = skillsRows[skillsModalIndex];
    if (!row) return null;
    return buildSkillPreview(row.skillMdPath, 12);
  }, [skillsRows, skillsModalIndex]);
  const [modelSearchQuery, setModelSearchQuery] = useState("");
  /** Bumped when the server catalog changes, so the model picker re-reads it. */
  const [catalogVersion, setCatalogVersion] = useState(0);
  /** A model picked for a provider that had no key yet; applied once the key is saved. */
  const pendingModelRef = useRef<{ provider: ProviderId; modelId: string } | null>(null);
  const [showSandboxPicker, setShowSandboxPicker] = useState(false);
  const [sandboxSettings, setSandboxSettingsState] = useState<SandboxSettings>(() => agent.getSandboxSettings());
  const [sandboxSettingsFocusIndex, setSandboxSettingsFocusIndex] = useState(0);
  const [sandboxSettingsEditing, setSandboxSettingsEditing] = useState<string | null>(null);
  const [sandboxSettingsEditBuffer, setSandboxSettingsEditBuffer] = useState("");
  const [showRecapPicker, setShowRecapPicker] = useState(false);
  const [showBrowserPicker, setShowBrowserPicker] = useState(false);
  const [browserModeState, setBrowserModeState] = useState<BrowserMode>(() => browserMode());
  const [browserPickerIndex, setBrowserPickerIndex] = useState(0);
  const [showProjectPicker, setShowProjectPicker] = useState(false);
  const [projectPickerIndex, setProjectPickerIndex] = useState(0);
  const [projectEntries, setProjectEntries] = useState<RecentProject[]>([]);
  const [projectPathQuery, setProjectPathQuery] = useState("");
  const [recapsEnabled, setRecapsEnabledState] = useState(() => agent.getRecapsEnabled());
  const [activeToolCalls, setActiveToolCalls] = useState<ToolCall[]>([]);
  // A tool call the model is still writing (its arguments stream before the call can run).
  const [preparingTool, setPreparingTool] = useState<{ name: string; chars: number } | null>(null);
  // When the live turn last heard from the agent, for the "Waiting for the model" line.
  const lastStreamActivityRef = useRef(0);
  const [sessionTitle, setSessionTitle] = useState<string | null>(() => agent.getSessionTitle());
  const [sessionId, setSessionId] = useState<string | null>(() => agent.getSessionId());
  const [sessionRecap, setSessionRecap] = useState<string | null>(() => agent.getSessionRecap());
  const [gitBranch, setGitBranch] = useState<string | null>(() => readGitBranch(agent.getCwd()));
  const [showApiKeyModal, setShowApiKeyModal] = useState(false);
  const [apiKeyError, setApiKeyError] = useState<string | null>(null);
  const [apiKeyRows, setApiKeyRows] = useState<KeyProviderRow[]>([]);
  const [apiKeyIndex, setApiKeyIndex] = useState(0);
  const apiKeyIndexRef = useRef(0);
  apiKeyIndexRef.current = apiKeyIndex;
  /** Set when the key dialog is asking for one server-defined provider's key. */
  const [showSlashMenu, setShowSlashMenu] = useState(false);
  const [slashMenuIndex, setSlashMenuIndex] = useState(0);
  const [slashSearchQuery, setSlashSearchQuery] = useState("");
  const [btwState, setBtwState] = useState<BtwState | null>(null);
  const btwAbortRef = useRef<AbortController | null>(null);
  const btwStateRef = useRef<BtwState | null>(null);
  const [askQuestions, setAskQuestions] = useState<PlanQuestion[] | null>(null);
  // Load the project's unfinished tasks on startup: an interrupted run must
  // show its remaining work, while a completed list is history and stays out
  // of the panel.
  const [todos, setTodos] = useState<TodoItem[]>(() => remainingTodos(loadTodos(agent.getCwd())));
  const [updateNotice, setUpdateNotice] = useState<UpdateNotice | null>(null);
  const askResolveRef = useRef<((answer: string) => void) | null>(null);

  // Start MCP servers while the user is still typing the first message.
  useEffect(() => {
    agent.warmMcp();
  }, [agent]);

  // ask_user shows its questions in the same panel as plan questions; the
  // tool resolves when the user submits or dismisses the panel.
  useEffect(() => {
    agent.setAskUserHandler(async (questions) => {
      askResolveRef.current?.("The question was replaced by a newer one.");
      setPqs(initialPlanQuestionsState());
      setAskQuestions(askToPlanQuestions(questions));
      return new Promise<string>((resolve) => {
        askResolveRef.current = resolve;
      });
    });
    return () => {
      agent.setAskUserHandler(null);
      askResolveRef.current?.("The user closed Cortex before answering.");
      askResolveRef.current = null;
    };
  }, [agent]);
  const [reasoningEffortByModel, setReasoningEffortByModel] = useState<Record<string, ReasoningEffort>>(() =>
    Object.fromEntries(
      Object.entries(loadUserSettings().reasoningEffortByModel ?? {}).map(([modelId, effort]) => [
        normalizeModelId(modelId),
        effort,
      ]),
    ),
  );
  const [pasteBlocks, setPasteBlocks] = useState<PasteBlock[]>([]);
  const [activePlan, setActivePlan] = useState<Plan | null>(null);
  /** Incremented on each successful TUI copy; drives a brief "Copied" banner. */
  const [copyFlashId, setCopyFlashId] = useState(0);
  /** When set, the flash banner shows this warning instead of "Copied". */
  const [flashNotice, setFlashNotice] = useState<string | null>(null);
  const [expandedMessages, setExpandedMessages] = useState<Set<number>>(() => new Set());
  /** Transcript verbosity: "low" folds runs of quiet tool results into groups. */
  const [verbosity, setVerbosity] = useState<Verbosity>("low");
  /** Find-in-transcript: ctrl+f opens the query bar, enter/f3 cycle matches. */
  const [findOpen, setFindOpen] = useState(false);
  const [findQuery, setFindQuery] = useState("");
  const [findIndex, setFindIndex] = useState(-1);
  /**
   * Session info panel (ctrl+b): context, cost, LSP, cwd/branch and version.
   * `null` follows the terminal width, so the panel opens by itself on a wide
   * terminal: a panel the user has to discover is one most users never see.
   * The first ctrl+b pins an explicit choice and stops the auto behaviour.
   */
  const [panelChoice, setPanelChoice] = useState<boolean | null>(null);
  const [activeSubagent, setActiveSubagent] = useState<SubagentStatus | null>(null);
  const [pqs, setPqs] = useState<PlanQuestionsState>(initialPlanQuestionsState());
  const pasteCounterRef = useRef(0);
  const pasteBlocksRef = useRef<PasteBlock[]>([]);
  const apiKeyInputRef = useRef<TextareaRenderable>(null);
  const pendingApiKeyPasteRef = useRef<string | null>(null);
  const inputRef = useRef<TextareaRenderable>(null);
  const scrollRef = useRef<ScrollBoxRenderable>(null);
  const { width, height } = useTerminalDimensions();
  /** Wide enough to keep the transcript readable beside a 32 cell panel. */
  const sidebarOpen = panelChoice ?? width >= SESSION_PANEL_MIN_WIDTH;
  const processedInitial = useRef(false);
  const contentAccRef = useRef("");
  const reasoningAccRef = useRef("");
  const startTimeRef = useRef(0);
  const isProcessingRef = useRef(false);
  const hasApiKeyRef = useRef(initialHasApiKey);
  const showApiKeyModalRef = useRef(false);
  const queuedMessagesRef = useRef<QueuedMessage[]>([]);
  const processMessageRef = useRef<(text: string, displayText?: string) => Promise<void> | void>(() => {});
  const [queuedMessages, setQueuedMessages] = useState<string[]>([]);
  const modeInfoRef = useRef<(typeof MODES)[number]>(MODES[0]);
  const activeRunIdRef = useRef(0);
  const interruptedRunIdRef = useRef<number | null>(null);
  const activeTurnRef = useRef<ActiveTurnState | null>(null);
  const coordinatorRef = useRef(createTurnCoordinator());
  const bridgeRef = useRef<TelegramBridgeHandle | null>(null);
  const telegramAgentsRef = useRef<Map<string, Agent>>(new Map());
  const telegramEntryCountsRef = useRef<Map<string, number>>(new Map());
  const telegramSubagentUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const slackBridgeRef = useRef<SlackBridgeHandle | null>(null);
  const slackAgentsRef = useRef<Map<string, Agent>>(new Map());
  const slackEntryCountsRef = useRef<Map<string, number>>(new Map());
  const slackSubagentUnsubsRef = useRef<Map<string, () => void>>(new Map());
  const [showConnectModal, setShowConnectModal] = useState(false);
  const [showTelegramTokenModal, setShowTelegramTokenModal] = useState(false);
  const [showTelegramPanel, setShowTelegramPanel] = useState(false);
  const [telegramPanelIndex, setTelegramPanelIndex] = useState(0);
  const [telegramStatus, setTelegramStatus] = useState<TelegramBridgeStatus | null>(null);
  const [telegramPanelNote, setTelegramPanelNote] = useState<string | null>(null);
  const [telegramConfirmKey, setTelegramConfirmKey] = useState<string | null>(null);
  const [, setTelegramPanelTick] = useState(0);
  const [telegramTokenError, setTelegramTokenError] = useState<string | null>(null);
  const [showSlackTokenModal, setShowSlackTokenModal] = useState<"bot" | "app" | null>(null);
  const [showSlackPanel, setShowSlackPanel] = useState(false);
  const [slackPanelIndex, setSlackPanelIndex] = useState(0);
  const [slackStatus, setSlackStatus] = useState<SlackBridgeStatus | null>(null);
  const [slackPanelNote, setSlackPanelNote] = useState<string | null>(null);
  const [slackConfirmKey, setSlackConfirmKey] = useState<string | null>(null);
  const [, setSlackPanelTick] = useState(0);
  const [slackTokenError, setSlackTokenError] = useState<string | null>(null);
  const [connectModalIndex, setConnectModalIndex] = useState(0);
  const telegramTokenInputRef = useRef<TextareaRenderable>(null);
  const slackTokenInputRef = useRef<TextareaRenderable>(null);
  const showConnectModalRef = useRef(false);
  const showTelegramTokenModalRef = useRef(false);
  const showTelegramPanelRef = useRef(false);
  const showSlackTokenModalRef = useRef<"bot" | "app" | null>(null);
  const showSlackPanelRef = useRef(false);
  const [showMcpModal, setShowMcpModal] = useState(false);
  const [showMcpEditor, setShowMcpEditor] = useState(false);
  const [mcpSearchQuery, setMcpSearchQuery] = useState("");
  const [mcpModalIndex, setMcpModalIndex] = useState(0);
  const [mcpServers, setMcpServers] = useState<McpServerConfig[]>(() => loadMcpServers());
  const [mcpEditorDraft, setMcpEditorDraft] = useState<McpEditorDraft>(createEmptyMcpEditorDraft());
  const [mcpEditorField, setMcpEditorField] = useState<McpEditorField>("transport");
  const [mcpEditorSyncKey, setMcpEditorSyncKey] = useState(0);
  const [mcpEditorError, setMcpEditorError] = useState<string | null>(null);
  const [editingMcpId, setEditingMcpId] = useState<string | null>(null);
  const showMcpModalRef = useRef(false);
  const showMcpEditorRef = useRef(false);
  const mcpLabelRef = useRef<TextareaRenderable>(null);
  const mcpUrlRef = useRef<TextareaRenderable>(null);
  const mcpHeadersRef = useRef<TextareaRenderable>(null);
  const mcpCommandRef = useRef<TextareaRenderable>(null);
  const mcpArgsRef = useRef<TextareaRenderable>(null);
  const mcpCwdRef = useRef<TextareaRenderable>(null);
  const mcpEnvRef = useRef<TextareaRenderable>(null);
  const [showAgentsModal, setShowAgentsModal] = useState(false);
  const [showAgentsEditor, setShowAgentsEditor] = useState(false);
  const [subAgents, setSubAgents] = useState<CustomSubagentConfig[]>(() => loadValidSubAgents());
  const [agentsSearchQuery, setAgentsSearchQuery] = useState("");
  const [agentsModalIndex, setAgentsModalIndex] = useState(0);
  const [editingSubagent, setEditingSubagent] = useState<CustomSubagentConfig | null>(null);
  const [agentsEditorDraft, setAgentsEditorDraft] = useState({ name: "", instruction: "" });
  const [agentsEditorField, setAgentsEditorField] = useState<SubagentEditorField>("name");
  const [agentsEditorModelIndex, setAgentsEditorModelIndex] = useState(0);
  const [agentsEditorSyncKey, setAgentsEditorSyncKey] = useState(0);
  const [agentsEditorError, setAgentsEditorError] = useState<string | null>(null);
  const showAgentsModalRef = useRef(false);
  const showAgentsEditorRef = useRef(false);
  const subagentNameRef = useRef<TextareaRenderable>(null);
  const subagentInstructionRef = useRef<TextareaRenderable>(null);
  const [showScheduleModal, setShowScheduleModal] = useState(false);
  const [schedules, setSchedules] = useState<StoredSchedule[]>([]);
  const [scheduleSearchQuery, setScheduleSearchQuery] = useState("");
  const [scheduleModalIndex, setScheduleModalIndex] = useState(0);
  const showScheduleModalRef = useRef(false);

  const fileIndexRef = useRef<FileIndex | null>(null);
  if (!fileIndexRef.current) {
    fileIndexRef.current = new FileIndex(agent.getCwd());
  }
  const fileMentionCounterRef = useRef(0);
  const fileMentionBlocksRef = useRef<FileMentionBlock[]>([]);

  const handleFileAccept = useCallback((filePath: string, tokenInfo: { startPos: number; endPos: number }) => {
    const ta = inputRef.current;
    if (!ta) return;

    const id = ++fileMentionCounterRef.current;
    const block: FileMentionBlock = { id, path: fileIndexRef.current?.resolvePath(filePath) ?? filePath };
    fileMentionBlocksRef.current = [...fileMentionBlocksRef.current, block];

    const text = ta.plainText;
    const before = text.slice(0, tokenInfo.startPos);
    const after = text.slice(tokenInfo.endPos);
    const token = getFileMentionToken(block);
    const newText = `${before}${token} ${after}`;
    ta.setText(newText);
    ta.cursorOffset = before.length + token.length + 1;
  }, []);

  const typeahead = useTypeahead(inputRef, fileIndexRef.current, handleFileAccept);
  const typeaheadRef = useRef(typeahead);
  typeaheadRef.current = typeahead;

  const setMode = useCallback(
    (m: AgentMode) => {
      if (m === "agent" && mode === "plan" && activePlan) {
        const planText = [
          `# ${activePlan.title}`,
          activePlan.summary,
          "",
          ...activePlan.steps.map(
            (s, i) =>
              `${i + 1}. ${s.title}: ${s.description}${s.filePaths?.length ? ` (${s.filePaths.join(", ")})` : ""}`,
          ),
        ].join("\n");
        agent.setPlanContext(planText);
      }
      agent.setMode(m);
      setModeState(m);
      setModel(agent.getModel());
    },
    [agent, mode, activePlan],
  );
  const cycleMode = useCallback(() => {
    const idx = MODES.findIndex((m) => m.id === mode);
    setMode(MODES[(idx + 1) % MODES.length].id);
  }, [mode, setMode]);

  const modeEntry = MODES.find((m) => m.id === mode)!;
  const modeInfo = useMemo(() => ({ ...modeEntry, color: modeColor(t, modeEntry.id) }), [modeEntry, t]);
  modeInfoRef.current = modeInfo;
  const modelInfo = getAnyModelInfo(model);
  // Sub-agents run on the chat's provider, so they pick from its models.
  const subagentModels = modelsForProvider(agent.getProviderId());
  const contextStats = modelInfo ? agent.getContextStats(modelInfo.contextWindow, streamContent) : null;
  // Desktop's model dropdown: every catalog group, routed to its provider.
  const filteredModels = filterPickerEntries(buildPickerEntries(catalogVersion), modelSearchQuery);
  const filteredModelIds = filteredModels.map((m) => m.model.id);
  // Commands, switched-on skills first, other skills once the query means
  // something, and enabled MCP servers; see composeSlashMenuItems.
  const filteredSlashItems = useMemo(() => {
    if (!showSlashMenu) return SLASH_MENU_ITEMS;
    return composeSlashMenuItems({
      query: slashSearchQuery,
      skills: discoverSkills(agent.getCwd()),
      active: activeSkills,
      servers: mcpServers,
    });
  }, [showSlashMenu, slashSearchQuery, activeSkills, mcpServers, agent]);
  const mcpRows = buildMcpBrowseRows(mcpServers, POPULAR_MCP_CATALOG, mcpSearchQuery);
  const mcpEditorFields = mcpEditorDraft.transport === "stdio" ? MCP_STDIO_FIELDS : MCP_REMOTE_FIELDS;

  /** The text area that owns Ctrl+V for the focused MCP editor field. */
  const focusedMcpField = useCallback((): TextareaRenderable | null => {
    switch (mcpEditorField) {
      case "label":
        return mcpLabelRef.current;
      case "url":
        return mcpUrlRef.current;
      case "headers":
        return mcpHeadersRef.current;
      case "command":
        return mcpCommandRef.current;
      case "args":
        return mcpArgsRef.current;
      case "cwd":
        return mcpCwdRef.current;
      case "env":
        return mcpEnvRef.current;
      default:
        return null;
    }
  }, [mcpEditorField]);

  const pasteIntoMcpField = useCallback(() => {
    if (insertClipboardText(focusedMcpField(), MCP_SINGLE_LINE_FIELDS.has(mcpEditorField), setMcpEditorError)) {
      setMcpEditorError(null);
    }
  }, [focusedMcpField, mcpEditorField]);

  const pasteIntoAgentsField = useCallback(() => {
    const target =
      agentsEditorField === "name"
        ? subagentNameRef.current
        : agentsEditorField === "instruction"
          ? subagentInstructionRef.current
          : null;
    if (insertClipboardText(target, SUBAGENT_SINGLE_LINE_FIELDS.has(agentsEditorField), setAgentsEditorError)) {
      setAgentsEditorError(null);
    }
  }, [agentsEditorField]);
  // /project rows: recent workspaces narrowed by what's typed, plus an extra
  // "open this folder" row so a never-opened path is reachable from the picker.
  const projectPickerRows = useMemo(
    () => buildProjectPickerRows(projectEntries, projectPathQuery),
    [projectEntries, projectPathQuery],
  );
  const agentRows = useMemo(
    () => buildSubagentBrowseRows(subAgents, agentsSearchQuery),
    [subAgents, agentsSearchQuery],
  );
  const scheduleRows = useMemo(
    () => buildScheduleBrowseRows(schedules, scheduleSearchQuery),
    [schedules, scheduleSearchQuery],
  );

  const syncStoredMcpServers = useCallback((servers: McpServerConfig[]) => {
    setMcpServers(servers);
    saveMcpServers(servers);
  }, []);

  const applySandboxMode = useCallback(
    (next: SandboxMode) => {
      agent.setSandboxMode(next);
      for (const telegramAgent of telegramAgentsRef.current.values()) {
        telegramAgent.setSandboxMode(next);
      }
      setSandboxModeState(next);
      saveProjectSettings({ sandboxMode: next });
      saveUserSettings({ sandboxMode: next });
    },
    [agent],
  );

  const applySandboxSettings = useCallback(
    (next: SandboxSettings) => {
      agent.setSandboxSettings(next);
      for (const telegramAgent of telegramAgentsRef.current.values()) {
        telegramAgent.setSandboxSettings(next);
      }
      setSandboxSettingsState(next);
      saveProjectSettings({ sandbox: next });
      saveUserSettings({ sandbox: next });
    },
    [agent],
  );

  const openSandboxPicker = useCallback(() => {
    setSandboxSettingsFocusIndex(0);
    setSandboxSettingsEditing(null);
    setSandboxSettingsEditBuffer("");
    setShowSandboxPicker(true);
  }, []);

  const applyRecapsEnabled = useCallback(
    (enabled: boolean) => {
      agent.setRecapsEnabled(enabled);
      for (const telegramAgent of telegramAgentsRef.current.values()) {
        telegramAgent.setRecapsEnabled(enabled);
      }
      setRecapsEnabledState(enabled);
      saveRecapsEnabled(enabled);
      setSessionRecap(agent.getSessionRecap());
    },
    [agent],
  );

  const openRecapPicker = useCallback(() => {
    setShowRecapPicker(true);
  }, []);

  // Switching reconnects chrome-devtools on the next turn: the pool's key
  // includes the browser mode (mcp/pool.ts).
  const applyBrowserMode = useCallback((next: BrowserMode) => {
    setBrowserModeState(setBrowserMode(next));
  }, []);

  const openBrowserPicker = useCallback(() => {
    const current = browserMode();
    setBrowserModeState(current);
    setBrowserPickerIndex(Math.max(0, BROWSER_MODES.indexOf(current)));
    setShowBrowserPicker(true);
  }, []);

  const openThemePicker = useCallback(() => {
    setThemePickerIndex(
      Math.max(
        0,
        THEME_OPTIONS.findIndex((option) => option.id === themeId),
      ),
    );
    setShowThemePicker(true);
  }, [themeId]);

  const applyTheme = useCallback((id: string) => {
    setThemeId(id);
    saveColorTheme(id);
    setShowThemePicker(false);
  }, []);

  const setReasoningEfforts = useCallback((next: Record<string, ReasoningEffort>) => {
    setReasoningEffortByModel(next);
    saveUserSettings({ reasoningEffortByModel: next });
  }, []);

  const replacePasteBlocks = useCallback((next: PasteBlock[]) => {
    pasteBlocksRef.current = next;
    setPasteBlocks(next);
  }, []);

  const getModelReasoningEffort = useCallback(
    (modelId: string): ReasoningEffort | undefined => {
      const normalizedModelId = normalizeModelId(modelId);
      return getEffectiveReasoningEffort(normalizedModelId, reasoningEffortByModel[normalizedModelId]);
    },
    [reasoningEffortByModel],
  );

  const adjustModelReasoningEffort = useCallback(
    (modelId: string, direction: -1 | 1) => {
      const normalizedModelId = normalizeModelId(modelId);
      const supported = getSupportedReasoningEfforts(normalizedModelId);
      if (supported.length === 0) return;

      const current = getModelReasoningEffort(normalizedModelId);

      if (!current) {
        if (direction > 0) {
          setReasoningEfforts({ ...reasoningEffortByModel, [normalizedModelId]: supported[0] });
        }
        return;
      }

      const currentIndex = supported.indexOf(current);
      if (direction < 0 && currentIndex <= 0) {
        const { [normalizedModelId]: _, ...rest } = reasoningEffortByModel;
        setReasoningEfforts(rest);
      } else {
        const nextIndex = direction < 0 ? currentIndex - 1 : Math.min(supported.length - 1, currentIndex + 1);
        setReasoningEfforts({ ...reasoningEffortByModel, [normalizedModelId]: supported[nextIndex] });
      }
    },
    [getModelReasoningEffort, reasoningEffortByModel, setReasoningEfforts],
  );

  const snapshotMcpEditorDraft = useCallback((): McpEditorDraft => {
    return {
      ...mcpEditorDraft,
      label: mcpLabelRef.current?.plainText ?? mcpEditorDraft.label,
      url: mcpUrlRef.current?.plainText ?? mcpEditorDraft.url,
      headersText: mcpHeadersRef.current?.plainText ?? mcpEditorDraft.headersText,
      command: mcpCommandRef.current?.plainText ?? mcpEditorDraft.command,
      argsText: mcpArgsRef.current?.plainText ?? mcpEditorDraft.argsText,
      cwd: mcpCwdRef.current?.plainText ?? mcpEditorDraft.cwd,
      envText: mcpEnvRef.current?.plainText ?? mcpEditorDraft.envText,
    };
  }, [mcpEditorDraft]);

  const openMcpModal = useCallback(() => {
    const latest = loadMcpServers();
    setMcpServers(latest);
    setMcpSearchQuery("");
    setMcpModalIndex(0);
    setShowMcpModal(true);
    setShowMcpEditor(false);
    setEditingMcpId(null);
    setMcpEditorError(null);
  }, []);

  const openMcpEditor = useCallback((draft: McpEditorDraft, editingId: string | null = null) => {
    setMcpEditorDraft(draft);
    setEditingMcpId(editingId);
    setMcpEditorField("transport");
    setMcpEditorError(null);
    setMcpEditorSyncKey((n) => n + 1);
    setShowMcpEditor(true);
    setShowMcpModal(true);
  }, []);

  const openCatalogMcp = useCallback(
    (entry: (typeof POPULAR_MCP_CATALOG)[number]) => {
      const existing = mcpServers.find((server) => toMcpServerId(server.id) === toMcpServerId(entry.id));
      if (existing) {
        openMcpEditor(
          {
            label: existing.label,
            transport: existing.transport,
            url: existing.url ?? "",
            headersText: Object.entries(existing.headers ?? {})
              .map(([key, value]) => `${key}: ${value}`)
              .join("\n"),
            command: existing.command ?? "",
            argsText: (existing.args ?? []).join("\n"),
            cwd: existing.cwd ?? "",
            envText: Object.entries(existing.env ?? {})
              .map(([key, value]) => `${key}=${value}`)
              .join("\n"),
          },
          existing.id,
        );
        return;
      }
      openMcpEditor({
        ...createEmptyMcpEditorDraft(),
        label: entry.name,
        transport: entry.starterTransport ?? "stdio",
      });
    },
    [mcpServers, openMcpEditor],
  );

  const editSavedMcp = useCallback(
    (server: McpServerConfig) => {
      openMcpEditor(
        {
          label: server.label,
          transport: server.transport,
          url: server.url ?? "",
          headersText: Object.entries(server.headers ?? {})
            .map(([key, value]) => `${key}: ${value}`)
            .join("\n"),
          command: server.command ?? "",
          argsText: (server.args ?? []).join("\n"),
          cwd: server.cwd ?? "",
          envText: Object.entries(server.env ?? {})
            .map(([key, value]) => `${key}=${value}`)
            .join("\n"),
        },
        server.id,
      );
    },
    [openMcpEditor],
  );

  const toggleSavedMcp = useCallback(
    (server: McpServerConfig) => {
      syncStoredMcpServers(
        mcpServers.map((item) => (item.id === server.id ? { ...item, enabled: !item.enabled } : item)),
      );
    },
    [mcpServers, syncStoredMcpServers],
  );

  const deleteSavedMcp = useCallback(
    (server: McpServerConfig) => {
      syncStoredMcpServers(mcpServers.filter((item) => item.id !== server.id));
      setMcpModalIndex((idx) => Math.max(0, Math.min(idx, Math.max(0, mcpRows.length - 2))));
    },
    [mcpRows.length, mcpServers, syncStoredMcpServers],
  );

  const openAgentsModal = useCallback(() => {
    setSubAgents(loadValidSubAgents());
    setAgentsSearchQuery("");
    setAgentsModalIndex(0);
    setEditingSubagent(null);
    setAgentsEditorError(null);
    setShowAgentsEditor(false);
    setShowAgentsModal(true);
  }, []);

  const openScheduleModal = useCallback(() => {
    void agent
      .listSchedules()
      .then((latest) => {
        setSchedules(latest);
        setScheduleSearchQuery("");
        setScheduleModalIndex(0);
        setShowScheduleModal(true);
      })
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        setMessages((prev) => [...prev, buildAssistantEntry(`Failed to load schedules: ${message}`)]);
      });
  }, [agent]);

  const showScheduleDetails = useCallback(
    (schedule: StoredSchedule) => {
      void agent
        .getScheduleDaemonStatus()
        .then((status) => {
          setMessages((prev) => [...prev, buildAssistantEntry(formatScheduleDetails(schedule, status))]);
          setShowScheduleModal(false);
          setScheduleSearchQuery("");
          setTimeout(() => {
            try {
              scrollRef.current?.scrollTo(scrollRef.current?.scrollHeight ?? 99999);
            } catch {
              /* */
            }
          }, 10);
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          setMessages((prev) => [...prev, buildAssistantEntry(`Failed to load schedule details: ${message}`)]);
        });
    },
    [agent],
  );

  const removeSchedule = useCallback(
    (schedule: StoredSchedule) => {
      void agent
        .removeSchedule(schedule.id)
        .then(async (message) => {
          const latest = await agent.listSchedules();
          setSchedules(latest);
          setScheduleModalIndex((index) => Math.max(0, Math.min(index, Math.max(0, latest.length - 1))));
          setMessages((prev) => [...prev, buildAssistantEntry(message)]);
          setTimeout(() => {
            try {
              scrollRef.current?.scrollTo(scrollRef.current?.scrollHeight ?? 99999);
            } catch {
              /* */
            }
          }, 10);
        })
        .catch((err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          setMessages((prev) => [...prev, buildAssistantEntry(`Failed to remove schedule: ${message}`)]);
        });
    },
    [agent],
  );

  const openSubagentEditor = useCallback(
    (agent: CustomSubagentConfig | null) => {
      setEditingSubagent(agent);
      if (agent) {
        setAgentsEditorDraft({ name: agent.name, instruction: agent.instruction });
        setAgentsEditorModelIndex(
          Math.max(
            0,
            subagentModels.findIndex((model) => model.id === normalizeModelId(agent.model)),
          ),
        );
      } else {
        setAgentsEditorDraft({ name: "", instruction: "" });
        setAgentsEditorModelIndex(
          Math.max(
            0,
            subagentModels.findIndex((m) => m.id === model),
          ),
        );
      }
      setAgentsEditorField("name");
      setAgentsEditorError(null);
      setAgentsEditorSyncKey((n) => n + 1);
      setShowAgentsEditor(true);
      setShowAgentsModal(true);
    },
    [model, subagentModels],
  );

  const submitSubagentEditor = useCallback(() => {
    const name = (subagentNameRef.current?.plainText || "").trim();
    const instruction = subagentInstructionRef.current?.plainText || "";
    const model = subagentModels[agentsEditorModelIndex]?.id;

    if (!name) {
      setAgentsEditorError("Name is required.");
      return;
    }
    if (isReservedSubagentName(name)) {
      setAgentsEditorError('Names "general" and "explore" are reserved.');
      return;
    }
    if (!model) {
      setAgentsEditorError("Pick a valid model.");
      return;
    }

    const next = [...subAgents];
    if (editingSubagent) {
      const index = next.findIndex((item) => item.name === editingSubagent.name);
      if (index >= 0) next.splice(index, 1);
    }

    if (next.some((item) => item.name.toLowerCase() === name.toLowerCase())) {
      setAgentsEditorError("Another sub-agent already uses this name.");
      return;
    }

    next.push({ name, model, instruction });
    saveUserSettings({ subAgents: next });
    setSubAgents(loadValidSubAgents());
    setShowAgentsEditor(false);
    setEditingSubagent(null);
    setAgentsEditorError(null);
  }, [agentsEditorModelIndex, editingSubagent, subAgents, subagentModels]);

  const removeEditingSubagent = useCallback(() => {
    if (!editingSubagent) return;

    const next = subAgents.filter((item) => item.name !== editingSubagent.name);
    saveUserSettings({ subAgents: next });
    setSubAgents(loadValidSubAgents());
    setShowAgentsEditor(false);
    setEditingSubagent(null);
    setAgentsEditorError(null);
    setAgentsModalIndex(0);
  }, [editingSubagent, subAgents]);

  const submitMcpEditor = useCallback(() => {
    const draft: McpEditorDraft = {
      label: mcpLabelRef.current?.plainText || "",
      transport: mcpEditorDraft.transport,
      url: mcpUrlRef.current?.plainText || "",
      headersText: mcpHeadersRef.current?.plainText || "",
      command: mcpCommandRef.current?.plainText || "",
      argsText: mcpArgsRef.current?.plainText || "",
      cwd: mcpCwdRef.current?.plainText || "",
      envText: mcpEnvRef.current?.plainText || "",
    };

    const baseId = toMcpServerId(draft.label);
    const currentServers = loadMcpServers();

    const conflictingServer = currentServers.find((s) => s.id === baseId && s.id !== editingMcpId);
    if (conflictingServer) {
      setMcpEditorError(`Only one protocol is supported per MCP. Edit "${conflictingServer.label}" instead.`);
      return;
    }

    const id = editingMcpId ?? baseId;

    const server: McpServerConfig = {
      id,
      label: draft.label.trim(),
      enabled: true,
      transport: draft.transport,
      ...(draft.transport === "stdio"
        ? {
            command: draft.command.trim(),
            args: draft.argsText
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean),
            cwd: draft.cwd.trim() || undefined,
            env: Object.keys(parseEnvLines(draft.envText)).length ? parseEnvLines(draft.envText) : undefined,
          }
        : {
            url: draft.url.trim(),
            headers: Object.keys(parseHeaderLines(draft.headersText)).length
              ? parseHeaderLines(draft.headersText)
              : undefined,
            env: Object.keys(parseEnvLines(draft.envText)).length ? parseEnvLines(draft.envText) : undefined,
          }),
    };

    const validation = validateMcpServerConfig(server);
    if (!validation.ok) {
      setMcpEditorError(validation.error);
      return;
    }

    const nextServers = editingMcpId
      ? currentServers.map((item) =>
          item.id === editingMcpId ? { ...server, id: editingMcpId, enabled: item.enabled } : item,
        )
      : [...currentServers, server];
    saveMcpServers(nextServers);
    setMcpServers(nextServers);
    setShowMcpEditor(false);
    setEditingMcpId(null);
    setMcpEditorError(null);
    setMcpSearchQuery("");
    setMcpModalIndex(
      Math.max(
        0,
        nextServers.findIndex((item) => item.id === (editingMcpId ?? server.id)),
      ),
    );
  }, [editingMcpId, mcpEditorDraft.transport]);

  const cycleMcpEditorTransport = useCallback(
    (direction: 1 | -1 = 1) => {
      const draft = snapshotMcpEditorDraft();
      const order: Array<McpRemoteTransport | "stdio"> = ["stdio", "http", "sse"];
      const currentIndex = order.indexOf(draft.transport);
      const nextTransport = order[(currentIndex + direction + order.length) % order.length];
      const nextDraft = { ...draft, transport: nextTransport };
      setMcpEditorDraft(nextDraft);
      setMcpEditorField("transport");
      setMcpEditorSyncKey((n) => n + 1);

      if (!editingMcpId) return;

      const existing = mcpServers.find((server) => server.id === editingMcpId);
      if (!existing) return;

      const optimisticServer: McpServerConfig = {
        id: existing.id,
        label: nextDraft.label.trim() || existing.label,
        enabled: existing.enabled,
        transport: nextTransport,
        ...(nextTransport === "stdio"
          ? {
              command: nextDraft.command.trim() || existing.command,
              args: nextDraft.argsText
                .split("\n")
                .map((line) => line.trim())
                .filter(Boolean),
              cwd: nextDraft.cwd.trim() || undefined,
              env: Object.keys(parseEnvLines(nextDraft.envText)).length ? parseEnvLines(nextDraft.envText) : undefined,
            }
          : {
              url: nextDraft.url.trim() || existing.url,
              headers: Object.keys(parseHeaderLines(nextDraft.headersText)).length
                ? parseHeaderLines(nextDraft.headersText)
                : undefined,
              env: Object.keys(parseEnvLines(nextDraft.envText)).length ? parseEnvLines(nextDraft.envText) : undefined,
            }),
      };

      syncStoredMcpServers(mcpServers.map((server) => (server.id === editingMcpId ? optimisticServer : server)));
    },
    [editingMcpId, mcpServers, snapshotMcpEditorDraft, syncStoredMcpServers],
  );

  useEffect(() => {
    if (!showMcpEditor || !editingMcpId) return;

    const existing = mcpServers.find((server) => server.id === editingMcpId);
    if (!existing) return;
    if (existing.transport === mcpEditorDraft.transport) return;

    const syncedServer: McpServerConfig = {
      id: existing.id,
      label: mcpEditorDraft.label.trim() || existing.label,
      enabled: existing.enabled,
      transport: mcpEditorDraft.transport,
      ...(mcpEditorDraft.transport === "stdio"
        ? {
            command: mcpEditorDraft.command.trim() || undefined,
            args: mcpEditorDraft.argsText
              .split("\n")
              .map((line) => line.trim())
              .filter(Boolean),
            cwd: mcpEditorDraft.cwd.trim() || undefined,
            env: Object.keys(parseEnvLines(mcpEditorDraft.envText)).length
              ? parseEnvLines(mcpEditorDraft.envText)
              : undefined,
          }
        : {
            url: mcpEditorDraft.url.trim() || undefined,
            headers: Object.keys(parseHeaderLines(mcpEditorDraft.headersText)).length
              ? parseHeaderLines(mcpEditorDraft.headersText)
              : undefined,
            env: Object.keys(parseEnvLines(mcpEditorDraft.envText)).length
              ? parseEnvLines(mcpEditorDraft.envText)
              : undefined,
          }),
    };

    syncStoredMcpServers(mcpServers.map((server) => (server.id === editingMcpId ? syncedServer : server)));
  }, [editingMcpId, mcpEditorDraft, mcpServers, showMcpEditor, syncStoredMcpServers]);

  useEffect(() => {
    setMcpModalIndex((idx) => Math.max(0, Math.min(idx, Math.max(0, mcpRows.length - 1))));
  }, [mcpRows.length]);

  useEffect(() => {
    setScheduleModalIndex((idx) => Math.max(0, Math.min(idx, Math.max(0, scheduleRows.length - 1))));
  }, [scheduleRows.length]);

  const scrollToBottom = useCallback(() => {
    try {
      scrollRef.current?.scrollTo(scrollRef.current?.scrollHeight ?? 99999);
    } catch {
      /* */
    }
  }, []);

  // Streamed text lands in the refs above; the screen catches up once per frame.
  const scrollToBottomRef = useRef(scrollToBottom);
  scrollToBottomRef.current = scrollToBottom;
  const streamFragmentRef = useRef(createStreamFragment());
  const streamBatcher = useMemo(
    () =>
      createFrameBatcher(() => {
        const flushStart = Date.now();
        const cleaned = sanitizeContent(contentAccRef.current);
        const projected = streamFragmentRef.current.project(cleaned);
        if (projected.type !== "none") setStreamContent(cleaned);
        setStreamReasoning(reasoningAccRef.current);
        scrollToBottomRef.current();
        getPerfTrace().recordFlush(Date.now() - flushStart);
      }),
    [],
  );

  const clearLiveTurnUi = useCallback(() => {
    streamBatcher.cancel();
    reasoningAccRef.current = "";
    setStreamContent("");
    setStreamReasoning("");
    setActiveToolCalls([]);
    setActiveSubagent(null);
    setLiveTurnSourceLabel(null);
    contentAccRef.current = "";
    streamFragmentRef.current.reset();
  }, [streamBatcher]);

  const finishTurnProcessing = useCallback(() => {
    const nextQueued = queuedMessagesRef.current.shift();
    if (nextQueued) {
      setQueuedMessages(queuedMessagesRef.current.map((msg) => msg.displayText));
      isProcessingRef.current = false;
      void processMessageRef.current(nextQueued.text, nextQueued.displayText);
      return;
    }

    isProcessingRef.current = false;
    setIsProcessing(false);
  }, []);

  const beginLiveTurn = useCallback(
    (turn: Omit<ActiveTurnState, "latestAssistantText" | "flushedAssistantChars">) => {
      clearLiveTurnUi();
      activeTurnRef.current = {
        ...turn,
        latestAssistantText: "",
        flushedAssistantChars: 0,
      };
      isProcessingRef.current = true;
      setIsProcessing(true);
      // A finished list from the previous prompt should not come back as the
      // current prompt's context; unfinished items stay so the run can resume.
      setTodos((prev) => remainingTodos(prev));
      setLiveTurnSourceLabel(turn.sourceLabel ?? null);
      startTimeRef.current = Date.now();
    },
    [clearLiveTurnUi],
  );

  const flushPendingAssistantMessage = useCallback(() => {
    const activeTurn = activeTurnRef.current;
    if (!activeTurn) return;
    streamBatcher.cancel();

    const cleaned = sanitizeContent(contentAccRef.current);
    if (!cleaned) {
      contentAccRef.current = "";
      setStreamContent("");
      if (activeTurn.kind !== "local") {
        activeTurn.flushedAssistantChars = activeTurn.latestAssistantText.length;
      }
      return;
    }

    setMessages((prev) => [
      ...prev,
      buildAssistantEntry(cleaned, {
        modeColor: activeTurn.modeColor,
        remoteKey: activeTurn.remoteKey,
        sourceLabel: activeTurn.sourceLabel,
      }),
    ]);

    if (activeTurn.kind !== "local") {
      activeTurn.flushedAssistantChars = activeTurn.latestAssistantText.length;
    }

    contentAccRef.current = "";
    setStreamContent("");
    streamFragmentRef.current.reset();
  }, [streamBatcher]);

  const applyLocalAssistantDelta = useCallback(
    (delta: string) => {
      contentAccRef.current += delta;
      // Fast bursts use a shorter frame; slow trickles keep the calm default.
      streamBatcher.setInterval(delta.length > 32 ? STREAM_FRAME_MIN_MS : STREAM_FRAME_MS);
      streamBatcher.schedule();
    },
    [streamBatcher],
  );

  const applyTelegramAssistantPreview = useCallback(
    (fullContent: string) => {
      const activeTurn = activeTurnRef.current;
      if (!activeTurn || (activeTurn.kind !== "telegram" && activeTurn.kind !== "slack")) return;

      activeTurn.latestAssistantText = fullContent;
      contentAccRef.current = getUnflushedTelegramAssistantContent(fullContent, activeTurn.flushedAssistantChars);
      streamBatcher.schedule();
    },
    [streamBatcher],
  );

  const showLiveToolCalls = useCallback(
    (toolCalls: ToolCall[]) => {
      flushPendingAssistantMessage();
      setActiveToolCalls(toolCalls);
      setTimeout(scrollToBottom, 10);
    },
    [flushPendingAssistantMessage, scrollToBottom],
  );

  const appendLiveToolResult = useCallback(
    (toolCall: ToolCall, toolResult: ToolResult) => {
      const activeTurn = activeTurnRef.current;
      if (!activeTurn) return;

      setMessages((prev) => [
        ...prev,
        buildToolResultEntry(toolCall, toolResult, {
          modeColor: activeTurn.modeColor,
          remoteKey: activeTurn.remoteKey,
          sourceLabel: activeTurn.sourceLabel,
        }),
      ]);

      if (toolResult.plan?.questions?.length) {
        setActivePlan(toolResult.plan);
        setPqs(initialPlanQuestionsState());
      }
      if (toolCall.function.name === "todo_write" && toolResult.success) {
        setTodos(todosFromToolArgs(toolCall.function.arguments) ?? []);
      }

      setActiveToolCalls([]);
      setTimeout(scrollToBottom, 10);
    },
    [scrollToBottom],
  );

  const syncRemoteTurnEntries = useCallback((activeTurn: ActiveTurnState) => {
    if (activeTurn.kind === "local" || activeTurn.userId === undefined || !activeTurn.remoteKey) return;

    const channel = activeTurn.kind === "slack" ? "Slack" : "Telegram";
    const counts = activeTurn.kind === "slack" ? slackEntryCountsRef.current : telegramEntryCountsRef.current;
    const key = `${activeTurn.kind}:${String(activeTurn.userId)}`;
    const currentEntries = activeTurn.agent.getChatEntries();
    const syncedCount = counts.get(key) ?? 0;
    if (currentEntries.length <= syncedCount) return;

    const delta = decorateTelegramEntries(
      currentEntries.slice(syncedCount),
      activeTurn.userId,
      activeTurn.remoteKey,
      channel,
    );
    counts.set(key, currentEntries.length);
    setMessages((prev) => replaceTurnEntries(prev, activeTurn.remoteKey!, delta));
  }, []);

  const finalizeActiveTurn = useCallback(
    ({ wasInterrupted = false, hadError = false }: { wasInterrupted?: boolean; hadError?: boolean } = {}) => {
      const activeTurn = activeTurnRef.current;
      if (!activeTurn) {
        finishTurnProcessing();
        return;
      }

      const finalContent = sanitizeContent(contentAccRef.current);
      if (!wasInterrupted && finalContent) {
        setMessages((prev) => [
          ...prev,
          buildAssistantEntry(finalContent, {
            modeColor: activeTurn.modeColor,
            remoteKey: activeTurn.remoteKey,
            sourceLabel: activeTurn.sourceLabel,
          }),
        ]);
      }

      if (!wasInterrupted && !hadError) {
        if (activeTurn.kind === "local" && activeTurn.agent.getSessionId()) {
          setMessages((prev) => {
            const fresh = activeTurn.agent.getChatEntries();
            let prevUserIdx = 0;
            for (let i = 0; i < fresh.length; i++) {
              if (fresh[i]!.type !== "user") continue;
              while (prevUserIdx < prev.length && prev[prevUserIdx]!.type !== "user") prevUserIdx++;
              if (prevUserIdx < prev.length) {
                fresh[i] = { ...fresh[i]!, content: prev[prevUserIdx]!.content };
                prevUserIdx++;
              }
            }
            return fresh;
          });
          setSessionTitle(activeTurn.agent.getSessionTitle());
          setSessionId(activeTurn.agent.getSessionId());
          setSessionRecap(activeTurn.agent.getSessionRecap());
        } else if (activeTurn.kind === "telegram" || activeTurn.kind === "slack") {
          syncRemoteTurnEntries(activeTurn);
        }
      }

      activeTurnRef.current = null;
      clearLiveTurnUi();
      finishTurnProcessing();
      setTimeout(scrollToBottom, 50);
    },
    [clearLiveTurnUi, finishTurnProcessing, scrollToBottom, syncRemoteTurnEntries],
  );

  const wireTelegramAgentUi = useCallback((userId: number, telegramAgent: Agent) => {
    const key = `telegram:${String(userId)}`;
    if (!telegramEntryCountsRef.current.has(key)) {
      telegramEntryCountsRef.current.set(key, telegramAgent.getChatEntries().length);
    }

    if (telegramSubagentUnsubsRef.current.has(key)) {
      return;
    }

    const unsubscribe = telegramAgent.onSubagentStatus((status) => {
      if (activeTurnRef.current?.agent !== telegramAgent) return;
      setActiveSubagent(status);
    });
    telegramSubagentUnsubsRef.current.set(key, unsubscribe);
  }, []);

  const getTelegramAgent = useCallback(
    (userId: number) => {
      const map = telegramAgentsRef.current;
      const key = String(userId);
      const existing = map.get(key);
      if (existing) {
        wireTelegramAgentUi(userId, existing);
        return existing;
      }

      const apiKey = getApiKey();
      if (!apiKey) {
        throw new Error("API key required. Add one with /provider or set your provider's API key env var.");
      }

      const u = loadUserSettings();
      const sid = u.telegram?.sessionsByUserId?.[String(userId)];
      const a = new Agent(apiKey, startupConfig.baseURL, startupConfig.model, startupConfig.maxToolRounds, {
        session: sid,
        sandboxMode,
        sandboxSettings,
      });
      if (!sid && a.getSessionId()) {
        saveUserSettings({
          telegram: {
            ...u.telegram,
            sessionsByUserId: {
              ...u.telegram?.sessionsByUserId,
              [String(userId)]: a.getSessionId()!,
            },
          },
        });
      }
      wireTelegramAgentUi(userId, a);
      map.set(key, a);
      return a;
    },
    [sandboxMode, sandboxSettings, startupConfig, wireTelegramAgentUi],
  );

  const appendTelegramUserMessage = useCallback(
    (event: { turnKey: string; userId: number; content: string }) => {
      const telegramAgent = getTelegramAgent(event.userId);
      beginLiveTurn({
        kind: "telegram",
        agent: telegramAgent,
        remoteKey: event.turnKey,
        userId: event.userId,
        sourceLabel: getTelegramSourceLabel("assistant", event.userId),
      });
      setMessages((prev) => [
        ...prev,
        buildUserEntry(event.content, {
          remoteKey: event.turnKey,
          sourceLabel: getTelegramSourceLabel("user", event.userId),
        }),
      ]);
      setTimeout(scrollToBottom, 10);
    },
    [beginLiveTurn, getTelegramAgent, scrollToBottom],
  );

  const upsertTelegramAssistantMessage = useCallback(
    (event: { turnKey: string; userId: number; content: string; done: boolean }) => {
      if (activeTurnRef.current?.remoteKey !== event.turnKey) {
        const telegramAgent = getTelegramAgent(event.userId);
        beginLiveTurn({
          kind: "telegram",
          agent: telegramAgent,
          remoteKey: event.turnKey,
          userId: event.userId,
          sourceLabel: getTelegramSourceLabel("assistant", event.userId),
        });
      }

      applyTelegramAssistantPreview(event.content);
      if (event.done) {
        finalizeActiveTurn();
      }
    },
    [applyTelegramAssistantPreview, beginLiveTurn, finalizeActiveTurn, getTelegramAgent],
  );

  const showTelegramToolCalls = useCallback(
    (event: { turnKey: string; userId: number; toolCalls: ToolCall[] }) => {
      if (activeTurnRef.current?.remoteKey !== event.turnKey) {
        const telegramAgent = getTelegramAgent(event.userId);
        beginLiveTurn({
          kind: "telegram",
          agent: telegramAgent,
          remoteKey: event.turnKey,
          userId: event.userId,
          sourceLabel: getTelegramSourceLabel("assistant", event.userId),
        });
      }
      showLiveToolCalls(event.toolCalls);
    },
    [beginLiveTurn, getTelegramAgent, showLiveToolCalls],
  );

  const appendTelegramToolResult = useCallback(
    (event: { turnKey: string; userId: number; toolCall: ToolCall; toolResult: ToolResult }) => {
      if (activeTurnRef.current?.remoteKey !== event.turnKey) {
        const telegramAgent = getTelegramAgent(event.userId);
        beginLiveTurn({
          kind: "telegram",
          agent: telegramAgent,
          remoteKey: event.turnKey,
          userId: event.userId,
          sourceLabel: getTelegramSourceLabel("assistant", event.userId),
        });
      }
      appendLiveToolResult(event.toolCall, event.toolResult);
    },
    [appendLiveToolResult, beginLiveTurn, getTelegramAgent],
  );

  const wireSlackAgentUi = useCallback((userId: string, slackAgent: Agent) => {
    const key = `slack:${userId}`;
    if (!slackEntryCountsRef.current.has(key)) {
      slackEntryCountsRef.current.set(key, slackAgent.getChatEntries().length);
    }

    if (slackSubagentUnsubsRef.current.has(key)) return;

    const unsubscribe = slackAgent.onSubagentStatus((status) => {
      if (activeTurnRef.current?.agent !== slackAgent) return;
      setActiveSubagent(status);
    });
    slackSubagentUnsubsRef.current.set(key, unsubscribe);
  }, []);

  const getSlackAgent = useCallback(
    (userId: string) => {
      const map = slackAgentsRef.current;
      const existing = map.get(userId);
      if (existing) {
        wireSlackAgentUi(userId, existing);
        return existing;
      }

      const apiKey = getApiKey();
      if (!apiKey) {
        throw new Error("API key required. Add one with /provider or set your provider's API key env var.");
      }

      const u = loadUserSettings();
      const sid = u.slack?.sessionsByUserId?.[userId];
      const a = new Agent(apiKey, startupConfig.baseURL, startupConfig.model, startupConfig.maxToolRounds, {
        session: sid,
        sandboxMode,
        sandboxSettings,
      });
      if (!sid && a.getSessionId()) {
        saveUserSettings({
          slack: {
            ...u.slack,
            sessionsByUserId: {
              ...u.slack?.sessionsByUserId,
              [userId]: a.getSessionId()!,
            },
          },
        });
      }
      wireSlackAgentUi(userId, a);
      map.set(userId, a);
      return a;
    },
    [sandboxMode, sandboxSettings, startupConfig, wireSlackAgentUi],
  );

  const appendSlackUserMessage = useCallback(
    (event: { turnKey: string; userId: string; content: string }) => {
      const slackAgent = getSlackAgent(event.userId);
      beginLiveTurn({
        kind: "slack",
        agent: slackAgent,
        remoteKey: event.turnKey,
        userId: event.userId,
        sourceLabel: getTelegramSourceLabel("assistant", event.userId, "Slack"),
      });
      setMessages((prev) => [
        ...prev,
        buildUserEntry(event.content, {
          remoteKey: event.turnKey,
          sourceLabel: getTelegramSourceLabel("user", event.userId, "Slack"),
        }),
      ]);
      setTimeout(scrollToBottom, 10);
    },
    [beginLiveTurn, getSlackAgent, scrollToBottom],
  );

  const upsertSlackAssistantMessage = useCallback(
    (event: { turnKey: string; userId: string; content: string; done: boolean }) => {
      if (activeTurnRef.current?.remoteKey !== event.turnKey) {
        const slackAgent = getSlackAgent(event.userId);
        beginLiveTurn({
          kind: "slack",
          agent: slackAgent,
          remoteKey: event.turnKey,
          userId: event.userId,
          sourceLabel: getTelegramSourceLabel("assistant", event.userId, "Slack"),
        });
      }

      applyTelegramAssistantPreview(event.content);
      if (event.done) finalizeActiveTurn();
    },
    [applyTelegramAssistantPreview, beginLiveTurn, finalizeActiveTurn, getSlackAgent],
  );

  const showSlackToolCalls = useCallback(
    (event: { turnKey: string; userId: string; toolCalls: ToolCall[] }) => {
      if (activeTurnRef.current?.remoteKey !== event.turnKey) {
        const slackAgent = getSlackAgent(event.userId);
        beginLiveTurn({
          kind: "slack",
          agent: slackAgent,
          remoteKey: event.turnKey,
          userId: event.userId,
          sourceLabel: getTelegramSourceLabel("assistant", event.userId, "Slack"),
        });
      }
      showLiveToolCalls(event.toolCalls);
    },
    [beginLiveTurn, getSlackAgent, showLiveToolCalls],
  );

  const appendSlackToolResult = useCallback(
    (event: { turnKey: string; userId: string; toolCall: ToolCall; toolResult: ToolResult }) => {
      if (activeTurnRef.current?.remoteKey !== event.turnKey) {
        const slackAgent = getSlackAgent(event.userId);
        beginLiveTurn({
          kind: "slack",
          agent: slackAgent,
          remoteKey: event.turnKey,
          userId: event.userId,
          sourceLabel: getTelegramSourceLabel("assistant", event.userId, "Slack"),
        });
      }
      appendLiveToolResult(event.toolCall, event.toolResult);
    },
    [appendLiveToolResult, beginLiveTurn, getSlackAgent],
  );

  const startSlackBridge = useCallback(() => {
    const botToken = getSlackBotToken();
    const appToken = getSlackAppToken();
    if (!botToken || !appToken || !getApiKey()) return;
    if (slackBridgeRef.current) return;

    const bridge = createSlackBridge({
      botToken,
      appToken,
      getApprovedUserIds: () => loadUserSettings().slack?.approvedUserIds ?? [],
      getDmChannel: (userId) => loadUserSettings().slack?.dmByUserId?.[userId],
      coordinator: coordinatorRef.current,
      getSlackAgent,
      onUserMessage: appendSlackUserMessage,
      onAssistantMessage: upsertSlackAssistantMessage,
      onToolCalls: showSlackToolCalls,
      onToolResult: appendSlackToolResult,
      onError: (msg) => {
        setMessages((p) => [...p, { type: "assistant", content: `Slack: ${msg}`, timestamp: new Date() }]);
      },
      onStatus: (status) => setSlackStatus(status),
      onPaired: (userId) => {
        setSlackPanelTick((n) => n + 1);
        setMessages((p) => [
          ...p,
          {
            type: "assistant",
            content: `Slack: user ${userId} paired. Messages sent there now run here.`,
            timestamp: new Date(),
          },
        ]);
      },
    });
    slackBridgeRef.current = bridge;
    bridge.start();
  }, [appendSlackToolResult, appendSlackUserMessage, getSlackAgent, showSlackToolCalls, upsertSlackAssistantMessage]);

  const startTelegramBridge = useCallback(() => {
    const token = getTelegramBotToken();
    if (!token || !getApiKey()) return;
    if (bridgeRef.current) return;

    const bridge = createTelegramBridge({
      token,
      getApprovedUserIds: () => loadUserSettings().telegram?.approvedUserIds ?? [],
      coordinator: coordinatorRef.current,
      getTelegramAgent,
      onUserMessage: appendTelegramUserMessage,
      onAssistantMessage: upsertTelegramAssistantMessage,
      onToolCalls: showTelegramToolCalls,
      onToolResult: appendTelegramToolResult,
      onError: (msg) => {
        setMessages((p) => [...p, { type: "assistant", content: `Telegram: ${msg}`, timestamp: new Date() }]);
      },
      onStatus: (status) => setTelegramStatus(status),
      onPaired: (userId) => {
        setTelegramPanelTick((n) => n + 1);
        setMessages((p) => [
          ...p,
          {
            type: "assistant",
            content: `Telegram: chat ${userId} paired. Messages sent there now run here.`,
            timestamp: new Date(),
          },
        ]);
      },
    });
    bridgeRef.current = bridge;
    bridge.start();
  }, [
    appendTelegramToolResult,
    appendTelegramUserMessage,
    getTelegramAgent,
    showTelegramToolCalls,
    upsertTelegramAssistantMessage,
  ]);

  /** Start long polling when a bot token is already saved (pairing UI is optional if already approved). */
  useEffect(() => {
    if (!hasApiKey) return;
    if (!getTelegramBotToken()) return;
    startTelegramBridge();
  }, [hasApiKey, startTelegramBridge]);

  /** Start the Slack socket when both tokens are saved. */
  useEffect(() => {
    if (!hasApiKey) return;
    if (!slackConfigured()) return;
    startSlackBridge();
  }, [hasApiKey, startSlackBridge]);

  const handleExit = useCallback(() => {
    void bridgeRef.current?.stop();
    bridgeRef.current = null;
    void slackBridgeRef.current?.stop();
    slackBridgeRef.current = null;
    onExit?.();
  }, [onExit]);

  const showCopyBanner = useCallback(() => {
    setFlashNotice(null);
    setCopyFlashId((n) => n + 1);
  }, []);

  const showFlashNotice = useCallback((notice: string) => {
    setFlashNotice(notice);
    setCopyFlashId((n) => n + 1);
  }, []);

  /** Match OpenCode: OSC 52 + real OS clipboard; used from keyboard and root onMouseUp. */
  const copyTuiSelectionToHost = useCallback((): boolean => {
    if (!renderer.hasSelection) return false;
    const sel = renderer.getSelection();
    const text = sel ? getCompactTuiSelectionText(sel) : "";
    if (!text) return false;
    renderer.copyToClipboardOSC52(text);
    const hostCopied = copyTextToHostClipboard(text);
    renderer.clearSelection();
    if (hostCopied) {
      showCopyBanner();
    } else {
      // OSC 52 alone: the terminal may hold it, but nothing is on the
      // desktop clipboard, so pasting into another app would do nothing.
      showFlashNotice("Copied in the terminal only: no clipboard tool found");
    }
    return true;
  }, [renderer, showCopyBanner, showFlashNotice]);

  const handleRootMouseUp = useCallback(() => {
    copyTuiSelectionToHost();
  }, [copyTuiSelectionToHost]);

  useEffect(() => {
    if (copyFlashId === 0) return;
    const id = setTimeout(() => setCopyFlashId(0), 2000);
    return () => clearTimeout(id);
  }, [copyFlashId]);

  const openApiKeyModal = useCallback((provider?: ProviderId, slug?: string) => {
    showApiKeyModalRef.current = true;
    // The server's provider list, like Desktop's Provider API Keys panel,
    // opened on the provider asked for (a server provider by slug).
    const { rows, index } = keyProvidersFor(getKeyProviders(), provider ?? getProviderId(), slug);
    setApiKeyRows(rows);
    setApiKeyIndex(index);
    setApiKeyError(null);
    setShowApiKeyModal(true);
  }, []);

  /**
   * Switch to `modelId`, and to the provider that serves it, like picking a
   * model in Desktop. A provider without a key opens the key dialog first; the
   * model is applied once the key is saved.
   */
  const selectModel = useCallback(
    (modelId: string, provider: ProviderId) => {
      const key = getModelApiKey(provider, modelId);
      if (!key) {
        pendingModelRef.current = { provider, modelId };
        openApiKeyModal(provider, parseDynamicModelId(modelId)?.[0]);
        return;
      }
      if (provider !== agent.getProviderId()) agent.setProvider(provider, key ?? "");
      agent.setModel(modelId);
      setModel(modelId);
      saveModelSelection(provider, modelId);
      if (loadProjectSettings().model) saveProjectSettings({ model: modelId });
    },
    [agent, openApiKeyModal],
  );

  const closeApiKeyModal = useCallback(() => {
    showApiKeyModalRef.current = false;
    setApiKeyError(null);
    setShowApiKeyModal(false);
  }, []);

  const cycleApiKeyProvider = useCallback(
    (dir: number) => {
      const count = apiKeyRows.length;
      if (count > 1) setApiKeyIndex((i) => (i + dir + count) % count);
      setApiKeyError(null);
    },
    [apiKeyRows.length],
  );

  const submitApiKey = useCallback(() => {
    const apiKey = cleanApiKey(apiKeyInputRef.current?.plainText || "");
    if (!apiKey) {
      setApiKeyError("Enter an API key to continue.");
      return;
    }
    if (apiKey.length < 8) {
      setApiKeyError("That key looks too short.");
      return;
    }
    const row = apiKeyRows[apiKeyIndex];
    if (!row) return;
    const apiKeySlug = row.provider === "dynamic" ? row.slug : undefined;
    if (apiKeySlug) {
      // One server-defined provider's key: saved by slug, never sent to the Cortex server.
      saveDynamicKey(apiKeySlug, apiKey);
      const pending = pendingModelRef.current;
      pendingModelRef.current = null;
      // The model picked before the key was asked for, else this provider's
      // first model, so chat works right after saving.
      const modelId =
        pending?.provider === "dynamic" && parseDynamicModelId(pending.modelId)?.[0] === apiKeySlug
          ? pending.modelId
          : getDynamicProvider(apiKeySlug)?.models[0]?.id;
      agent.setProvider("dynamic", apiKey);
      if (modelId) {
        agent.setModel(modelId);
        setModel(modelId);
        saveModelSelection("dynamic", modelId);
      }
      hasApiKeyRef.current = true;
      showApiKeyModalRef.current = false;
      setHasApiKey(true);
      setApiKeyError(null);
      setShowApiKeyModal(false);
      apiKeyInputRef.current?.clear();
      return;
    }
    const apiKeyProvider = row.provider;
    saveProviderApiKey(apiKeyProvider, apiKey);
    if (apiKeyProvider !== getProviderId()) saveUserSettings({ provider: apiKeyProvider });
    agent.setProvider(apiKeyProvider, apiKey);
    // A new provider needs one of its own models: the one picked before the
    // key was asked for, else the model last used with it, else its default.
    const pending = pendingModelRef.current;
    pendingModelRef.current = null;
    const nextModel = pending?.provider === apiKeyProvider ? pending.modelId : getCurrentModel(modeInfoRef.current?.id);
    if (nextModel && nextModel !== agent.getModel()) {
      agent.setModel(nextModel);
      setModel(nextModel);
    }
    if (pending?.provider === apiKeyProvider) saveModelSelection(apiKeyProvider, pending.modelId);
    hasApiKeyRef.current = true;
    showApiKeyModalRef.current = false;
    setHasApiKey(true);
    setApiKeyError(null);
    setShowApiKeyModal(false);
    apiKeyInputRef.current?.clear();
    if (getTelegramBotToken()) {
      startTelegramBridge();
    }
  }, [agent, apiKeyIndex, apiKeyRows, startTelegramBridge]);

  useEffect(() => {
    hasApiKeyRef.current = hasApiKey;
  }, [hasApiKey]);

  useEffect(() => {
    showApiKeyModalRef.current = showApiKeyModal;
    // A paste into the prompt before any key exists opens this modal; carry
    // the pasted text over instead of dropping it.
    const pending = pendingApiKeyPasteRef.current;
    pendingApiKeyPasteRef.current = null;
    if (showApiKeyModal && pending) apiKeyInputRef.current?.insertText(pending);
  }, [showApiKeyModal]);

  /**
   * Turn a pasted image into a PasteBlock. The block keeps the saved file path
   * as its content, so on submit the prompt carries a real path that
   * `buildVisionUserMessages` turns into an image part for the model.
   */
  const applyImagePaste = useCallback(
    (image: PastedImage): boolean => {
      if (!hasApiKeyRef.current) {
        openApiKeyModal();
        return true;
      }

      let savedPath: string;
      try {
        savedPath = savePastedImage(image);
      } catch {
        return false;
      }

      if (modelInfo?.supportsVision === false) {
        showFlashNotice(`${modelInfo.name} can't read images — switch with /models`);
      }

      const id = ++pasteCounterRef.current;
      const block = { id, content: savedPath, lines: 1, isImage: true } satisfies PasteBlock;
      replacePasteBlocks([...pasteBlocksRef.current, block]);
      inputRef.current?.insertText(getPasteBlockToken(block));
      return true;
    },
    [modelInfo, openApiKeyModal, replacePasteBlocks, showFlashNotice],
  );

  /**
   * Shared by bracketed paste and Ctrl+V. Returns true when the text was
   * consumed (key modal, image path or multi-line block); false means it is
   * plain single-line text the caller should insert as-is.
   */
  const applyPromptPaste = useCallback(
    (text: string): boolean => {
      if (!hasApiKeyRef.current) {
        pendingApiKeyPasteRef.current = text.trim() || null;
        openApiKeyModal();
        return true;
      }

      // Some terminals paste a `data:image/...;base64,` URL or a bare base64
      // blob instead of raw bytes; both still decode to a usable image.
      const inlineImage = imageFromText(text);
      if (inlineImage) return applyImagePaste(inlineImage);

      const trimmed = text.trim();
      const imageExts = /\.(png|jpe?g|gif|webp|svg|bmp|ico|tiff?)$/i;
      if (imageExts.test(trimmed) && !trimmed.includes("\n")) {
        const id = ++pasteCounterRef.current;
        const block = { id, content: trimmed, lines: 1, isImage: true } satisfies PasteBlock;
        replacePasteBlocks([...pasteBlocksRef.current, block]);
        inputRef.current?.insertText(getPasteBlockToken(block));
        return true;
      }
      const lineCount = text.split("\n").length;
      if (lineCount < 2) return false;
      const id = ++pasteCounterRef.current;
      const block = { id, content: text, lines: lineCount } satisfies PasteBlock;
      replacePasteBlocks([...pasteBlocksRef.current, block]);
      inputRef.current?.insertText(getPasteBlockToken(block));
      return true;
    },
    [applyImagePaste, openApiKeyModal, replacePasteBlocks],
  );

  useEffect(() => {
    showConnectModalRef.current = showConnectModal;
  }, [showConnectModal]);
  useEffect(() => {
    showTelegramTokenModalRef.current = showTelegramTokenModal;
  }, [showTelegramTokenModal]);
  useEffect(() => {
    showTelegramPanelRef.current = showTelegramPanel;
  }, [showTelegramPanel]);
  useEffect(() => {
    showSlackTokenModalRef.current = showSlackTokenModal;
  }, [showSlackTokenModal]);
  useEffect(() => {
    showSlackPanelRef.current = showSlackPanel;
  }, [showSlackPanel]);
  useEffect(() => {
    showMcpModalRef.current = showMcpModal;
  }, [showMcpModal]);
  useEffect(() => {
    showMcpEditorRef.current = showMcpEditor;
  }, [showMcpEditor]);
  useEffect(() => {
    showAgentsModalRef.current = showAgentsModal;
  }, [showAgentsModal]);
  useEffect(() => {
    showAgentsEditorRef.current = showAgentsEditor;
  }, [showAgentsEditor]);
  useEffect(() => {
    showScheduleModalRef.current = showScheduleModal;
  }, [showScheduleModal]);
  useEffect(() => {
    return () => {
      void bridgeRef.current?.stop();
      bridgeRef.current = null;
      void slackBridgeRef.current?.stop();
      slackBridgeRef.current = null;
    };
  }, []);

  /** The Telegram panel (/telegram), like Desktop's Telegram page. Unpaired: a code is ready at once. */
  const openTelegramPanel = useCallback(() => {
    const telegram = loadUserSettings().telegram;
    if ((telegram?.approvedUserIds?.length ?? 0) === 0 && !currentPairingCode()) {
      createPairingCode({ validForMs: telegram?.pairingValidForMs, reusable: telegram?.pairingReusable });
    }
    setTelegramPanelIndex(0);
    setTelegramConfirmKey(null);
    setTelegramPanelNote(null);
    setTelegramStatus(bridgeRef.current?.getStatus() ?? null);
    setShowTelegramPanel(true);
  }, []);

  const activateTelegramPanelRow = useCallback(
    async (key: string) => {
      const telegram = loadUserSettings().telegram;
      const patch = telegramPanelPatch(key, telegram);
      setTelegramPanelNote(null);
      if (patch) {
        saveUserSettings({ telegram: { ...telegram, ...patch } });
        setTelegramConfirmKey(null);
        setTelegramPanelTick((n) => n + 1);
        return;
      }
      if (key === "token") {
        setShowTelegramPanel(false);
        setTelegramTokenError(null);
        setShowTelegramTokenModal(true);
        return;
      }
      if (key === "show-code") {
        createPairingCode({ validForMs: telegram?.pairingValidForMs, reusable: telegram?.pairingReusable });
        setTelegramPanelTick((n) => n + 1);
        return;
      }
      if (key === "take-over") {
        await bridgeRef.current?.stop();
        bridgeRef.current = null;
        acquireRemoteLock("telegram", "cli", { force: true });
        startTelegramBridge();
        setTelegramPanelNote("Took over Telegram. The other client stands down within 15 seconds.");
        return;
      }
      if (key === "test") {
        const bridge = bridgeRef.current;
        if (!bridge || bridge.getStatus().state !== "running") {
          setTelegramPanelNote(bridge?.getStatus().lastError ?? "Telegram is not connected.");
          return;
        }
        if ((telegram?.approvedUserIds?.length ?? 0) === 0) {
          setTelegramPanelNote("Pair a chat first: send /pair CODE to your bot.");
          return;
        }
        await bridge.notify("Test message from Cortex CLI. Run reports will look like this.");
        setTelegramPanelNote("Test message sent.");
        return;
      }
      if (key === "unpair" || key === "remove") {
        if (telegramConfirmKey !== key) {
          setTelegramConfirmKey(key);
          setTelegramPanelNote(`Press Enter again to ${key === "unpair" ? "unpair" : "remove the bot"}.`);
          return;
        }
        setTelegramConfirmKey(null);
        unpairAll();
        if (key === "remove") {
          await bridgeRef.current?.stop();
          bridgeRef.current = null;
          setTelegramStatus(null);
          const after = loadUserSettings().telegram;
          saveUserSettings({ telegram: { ...after, botToken: undefined } });
          setShowTelegramPanel(false);
          setMessages((p) => [
            ...p,
            { type: "assistant", content: "Telegram bot removed from this computer.", timestamp: new Date() },
          ]);
          return;
        }
        setTelegramPanelNote("Unpaired. The token is kept; Show pairing code to pair again.");
        setTelegramPanelTick((n) => n + 1);
      }
    },
    [telegramConfirmKey, startTelegramBridge],
  );

  const submitTelegramToken = useCallback(() => {
    const token = (telegramTokenInputRef.current?.plainText || "").trim();
    if (!token) {
      setTelegramTokenError("Paste your bot token from @BotFather.");
      return;
    }
    if (!getApiKey()) {
      setTelegramTokenError("Add an API key first.");
      return;
    }
    const u = loadUserSettings();
    saveUserSettings({ telegram: { ...u.telegram, botToken: token } });
    telegramTokenInputRef.current?.clear();
    setShowTelegramTokenModal(false);
    setTelegramTokenError(null);
    // A new token is a new bot: restart polling with it.
    void bridgeRef.current?.stop();
    bridgeRef.current = null;
    startTelegramBridge();
    openTelegramPanel();
  }, [startTelegramBridge, openTelegramPanel]);

  const beginTelegramFromConnect = useCallback(() => {
    setShowConnectModal(false);
    if (!getApiKey()) {
      setMessages((p) => [...p, { type: "assistant", content: "Add an API key first.", timestamp: new Date() }]);
      openApiKeyModal();
      return;
    }
    if (!getTelegramBotToken()) {
      setShowTelegramTokenModal(true);
      setTelegramTokenError(null);
      return;
    }
    startTelegramBridge();
    openTelegramPanel();
  }, [openApiKeyModal, startTelegramBridge, openTelegramPanel]);

  /** The Slack panel (/slack), like Desktop's Slack page. Unpaired: a code is ready at once. */
  const openSlackPanel = useCallback(() => {
    const slack = loadUserSettings().slack;
    if ((slack?.approvedUserIds?.length ?? 0) === 0 && !currentSlackPairingCode()) {
      createSlackPairingCode({ validForMs: slack?.pairingValidForMs, reusable: slack?.pairingReusable });
    }
    setSlackPanelIndex(0);
    setSlackConfirmKey(null);
    setSlackPanelNote(null);
    setSlackStatus(slackBridgeRef.current?.getStatus() ?? null);
    setShowSlackPanel(true);
  }, []);

  const activateSlackPanelRow = useCallback(
    async (key: string) => {
      const slack = loadUserSettings().slack;
      const patch = slackPanelPatch(key, slack);
      setSlackPanelNote(null);
      if (patch) {
        saveUserSettings({ slack: { ...slack, ...patch } });
        setSlackConfirmKey(null);
        setSlackPanelTick((n) => n + 1);
        return;
      }
      if (key === "token-bot" || key === "token-app") {
        setShowSlackPanel(false);
        setSlackTokenError(null);
        setShowSlackTokenModal(key === "token-bot" ? "bot" : "app");
        return;
      }
      if (key === "show-code") {
        createSlackPairingCode({ validForMs: slack?.pairingValidForMs, reusable: slack?.pairingReusable });
        setSlackPanelTick((n) => n + 1);
        return;
      }
      if (key === "take-over") {
        await slackBridgeRef.current?.stop();
        slackBridgeRef.current = null;
        acquireRemoteLock("slack", "cli", { force: true });
        startSlackBridge();
        setSlackPanelNote("Took over Slack. The other client stands down within 15 seconds.");
        return;
      }
      if (key === "test") {
        const bridge = slackBridgeRef.current;
        if (!bridge || bridge.getStatus().state !== "running") {
          setSlackPanelNote(bridge?.getStatus().lastError ?? "Slack is not connected.");
          return;
        }
        if ((slack?.approvedUserIds?.length ?? 0) === 0) {
          setSlackPanelNote("Pair a user first: send `pair CODE` in a DM to the app.");
          return;
        }
        await bridge.notify("Test message from Cortex CLI. Run reports will look like this.");
        setSlackPanelNote("Test message sent.");
        return;
      }
      if (key === "unpair" || key === "remove") {
        if (slackConfirmKey !== key) {
          setSlackConfirmKey(key);
          setSlackPanelNote(`Press Enter again to ${key === "unpair" ? "unpair" : "remove the app"}.`);
          return;
        }
        setSlackConfirmKey(null);
        unpairAllSlack();
        if (key === "remove") {
          await slackBridgeRef.current?.stop();
          slackBridgeRef.current = null;
          setSlackStatus(null);
          const after = loadUserSettings().slack;
          saveUserSettings({ slack: { ...after, botToken: undefined, appToken: undefined } });
          setShowSlackPanel(false);
          setMessages((p) => [
            ...p,
            { type: "assistant", content: "Slack app removed from this computer.", timestamp: new Date() },
          ]);
          return;
        }
        setSlackPanelNote("Unpaired. The tokens are kept; Show pairing code to pair again.");
        setSlackPanelTick((n) => n + 1);
      }
    },
    [slackConfirmKey, startSlackBridge],
  );

  const submitSlackToken = useCallback(() => {
    const field = showSlackTokenModal;
    if (!field) return;
    const token = (slackTokenInputRef.current?.plainText || "").trim();
    if (!token) {
      setSlackTokenError(field === "bot" ? "Paste the xoxb- bot token." : "Paste the xapp- app token.");
      return;
    }
    if (field === "bot" && !isSlackBotToken(token)) {
      setSlackTokenError("That does not look like a bot token: it starts with xoxb-.");
      return;
    }
    if (field === "app" && !isSlackAppToken(token)) {
      setSlackTokenError("That does not look like an app token: it starts with xapp-.");
      return;
    }
    if (!getApiKey()) {
      setSlackTokenError("Add an API key first.");
      return;
    }
    const u = loadUserSettings();
    saveUserSettings({
      slack: { ...u.slack, [field === "bot" ? "botToken" : "appToken"]: token },
    });
    slackTokenInputRef.current?.clear();
    setSlackTokenError(null);
    // Both tokens are needed: after the first, ask for the other instead of
    // dropping the user on a panel that cannot connect yet.
    if (field === "bot" && !getSlackAppToken()) {
      setShowSlackTokenModal("app");
      return;
    }
    if (field === "app" && !getSlackBotToken()) {
      setShowSlackTokenModal("bot");
      return;
    }
    setShowSlackTokenModal(null);
    // New tokens mean a new connection: restart the socket.
    void slackBridgeRef.current?.stop();
    slackBridgeRef.current = null;
    startSlackBridge();
    openSlackPanel();
  }, [showSlackTokenModal, startSlackBridge, openSlackPanel]);

  const beginSlackFromConnect = useCallback(() => {
    setShowConnectModal(false);
    if (!getApiKey()) {
      setMessages((p) => [...p, { type: "assistant", content: "Add an API key first.", timestamp: new Date() }]);
      openApiKeyModal();
      return;
    }
    if (!getSlackBotToken()) {
      setSlackTokenError(null);
      setShowSlackTokenModal("bot");
      return;
    }
    if (!getSlackAppToken()) {
      setSlackTokenError(null);
      setShowSlackTokenModal("app");
      return;
    }
    startSlackBridge();
    openSlackPanel();
  }, [openApiKeyModal, startSlackBridge, openSlackPanel]);

  const interruptActiveRun = useCallback(
    (key?: KeyEvent) => {
      if (btwStateRef.current) {
        btwAbortRef.current?.abort();
        btwAbortRef.current = null;
        btwStateRef.current = null;
        setBtwState(null);
        key?.preventDefault();
        key?.stopPropagation();
        return true;
      }
      if (!isProcessingRef.current) return false;
      key?.preventDefault();
      key?.stopPropagation();
      interruptedRunIdRef.current = activeRunIdRef.current;
      queuedMessagesRef.current = [];
      setQueuedMessages([]);
      const activeAgent = activeTurnRef.current?.agent ?? agent;
      activeTurnRef.current = null;
      clearLiveTurnUi();
      activeAgent.abort();
      return true;
    },
    [agent, clearLiveTurnUi],
  );

  useEffect(() => {
    const onInternalKey = (key: KeyEvent) => {
      if (isEscapeKey(key)) {
        interruptActiveRun(key);
      }
    };

    renderer._internalKeyInput.onInternal("keypress", onInternalKey);
    return () => {
      renderer._internalKeyInput.offInternal("keypress", onInternalKey);
    };
  }, [interruptActiveRun, renderer]);

  useEffect(() => {
    const onRawInput = (sequence: string) => {
      const parsed = parseKeypress(sequence, { useKittyKeyboard: renderer.useKittyKeyboard });
      if (parsed?.name === "escape" || sequence === "\u001b" || sequence === "\u001b\u001b") {
        return interruptActiveRun();
      }
      return false;
    };

    renderer.prependInputHandler(onRawInput);
    return () => {
      renderer.removeInputHandler(onRawInput);
    };
  }, [interruptActiveRun, renderer]);

  useEffect(() => {
    const onStdinData = (chunk: Buffer | string) => {
      const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      if (data.length === 1 && data[0] === 27) {
        interruptActiveRun();
      }
    };

    renderer.stdin.on("data", onStdinData);
    return () => {
      renderer.stdin.off("data", onStdinData);
    };
  }, [interruptActiveRun, renderer]);

  const applySessionSnapshot = useCallback(
    (snapshot: SessionSnapshot | null) => {
      setMessages(snapshot?.entries ?? []);
      setExpandedMessages(new Set());
      activeTurnRef.current = null;
      clearLiveTurnUi();
      setSessionTitle(snapshot?.session.title ?? null);
      setSessionId(snapshot?.session.id ?? agent.getSessionId());
      setSessionRecap(agent.getSessionRecap());
      setActivePlan(null);
      setPqs(initialPlanQuestionsState());
      setTodos(remainingTodos(loadTodos(agent.getCwd())));
      replacePasteBlocks([]);
      queuedMessagesRef.current = [];
      setQueuedMessages([]);
    },
    [agent, clearLiveTurnUi, replacePasteBlocks],
  );

  const resetToNewSession = useCallback(() => {
    applySessionSnapshot(agent.startNewSession());
  }, [agent, applySessionSnapshot]);

  /** Move the whole session to another project directory. */
  const switchProject = useCallback(
    async (target: string) => {
      const result = await agent.switchProject(target);
      if (!result.ok) {
        setMessages((prev) => [...prev, buildAssistantEntry(result.error)]);
        return;
      }

      // Everything below is scoped to the old project: rebuild it for the new one.
      fileIndexRef.current = new FileIndex(agent.getCwd());
      setGitBranch(readGitBranch(agent.getCwd()));
      applySessionSnapshot(result.snapshot);
      setMessages((prev) => [...prev, buildAssistantEntry(`Switched to ${agent.getCwd().replace(os.homedir(), "~")}`)]);
      setTimeout(scrollToBottom, 10);
    },
    [agent, applySessionSnapshot, scrollToBottom],
  );

  const openProjectPicker = useCallback(() => {
    setProjectPickerIndex(0);
    setProjectPathQuery("");
    setShowProjectPicker(true);
    agent
      .listRecentProjects(20)
      .then((projects) => {
        setProjectEntries(projects);
        const current = agent.getCwd();
        const idx = projects.findIndex((project) => project.path === current);
        setProjectPickerIndex(idx >= 0 ? idx : 0);
      })
      .catch(() => setProjectEntries([]));
  }, [agent]);

  // Run reports for terminal turns (Telegram → What to send); turns from
  // Telegram already answer in the chat.
  const reportRunToTelegram = useCallback(
    (event: RunEvent, info: { prompt: string; elapsedMs?: number; answer?: string; error?: string }) => {
      const bridge = bridgeRef.current;
      if (!bridge || bridge.getStatus().state !== "running") return;
      const telegram = loadUserSettings().telegram;
      const settings = resolveTelegramNotifySettings(telegram);
      if (!shouldNotify(event, settings)) return;
      const message = formatRunMessage(event, {
        ...info,
        project: path.basename(agent.getCwd()),
        includeAnswer: settings.includeAnswer,
      });
      void bridge.notify(message);
    },
    [agent],
  );

  // The same reports over Slack (Slack → What to send).
  const reportRunToSlack = useCallback(
    (event: RunEvent, info: { prompt: string; elapsedMs?: number; answer?: string; error?: string }) => {
      const bridge = slackBridgeRef.current;
      if (!bridge || bridge.getStatus().state !== "running") return;
      const settings = resolveSlackNotifySettings(loadUserSettings().slack);
      if (!shouldNotify(event, settings)) return;
      const message = formatRunMessage(event, {
        ...info,
        project: path.basename(agent.getCwd()),
        includeAnswer: settings.includeAnswer,
      });
      void bridge.notify(message);
    },
    [agent],
  );

  const processMessage = useCallback(
    async (text: string, displayText?: string) => {
      if (!text.trim() || isProcessingRef.current) return;
      const runId = ++activeRunIdRef.current;
      const isStale = () => activeRunIdRef.current !== runId;
      isProcessingRef.current = true;
      setIsProcessing(true);
      // A finished list from the previous prompt should not come back as the
      // current prompt's context; unfinished items stay so the run can resume.
      setTodos((prev) => remainingTodos(prev));
      if (!sessionTitle)
        agent
          .generateTitle((displayText ?? text).trim())
          .then(setSessionTitle)
          .catch(() => {});
      const promptForReport = (displayText ?? text).trim();
      const startedAt = Date.now();
      reportRunToTelegram("started", { prompt: promptForReport });
      reportRunToSlack("started", { prompt: promptForReport });
      await coordinatorRef.current.run(async () => {
        const color = modeInfoRef.current.color;
        beginLiveTurn({ kind: "local", agent, modeColor: color });
        lastStreamActivityRef.current = Date.now();
        setPreparingTool(null);
        setMessages((prev) => [...prev, buildUserEntry((displayText ?? text).trim(), { modeColor: color })]);
        setTimeout(scrollToBottom, 50);
        await new Promise((r) => setTimeout(r, 0));
        let turnHadError = false;
        let turnHadAuthError = false;
        try {
          for await (const chunk of agent.processMessage(text.trim())) {
            if (isStale()) {
              break;
            }
            lastStreamActivityRef.current = Date.now();

            switch (chunk.type) {
              case "content":
                applyLocalAssistantDelta(chunk.content || "");
                break;
              case "tool_input":
                if (chunk.toolInput) setPreparingTool({ name: chunk.toolInput.name, chars: chunk.toolInput.chars });
                break;
              case "reasoning":
                reasoningAccRef.current += chunk.content || "";
                streamBatcher.schedule();
                break;
              case "tool_calls":
                setPreparingTool(null);
                if (chunk.toolCalls) {
                  showLiveToolCalls(chunk.toolCalls);
                }
                break;
              case "tool_result":
                if (chunk.toolCall && chunk.toolResult) {
                  appendLiveToolResult(chunk.toolCall, chunk.toolResult);
                }
                break;
              case "error":
                turnHadError = true;
                if (chunk.isAuthError) {
                  turnHadAuthError = true;
                }
                contentAccRef.current += `\n${chunk.content || "Unknown error"}`;
                setStreamContent(contentAccRef.current);
                break;
              case "done":
                break;
            }
          }
        } catch {
          turnHadError = true;
          if (!isStale()) {
            contentAccRef.current += "\nAn unexpected error occurred.";
            setStreamContent(contentAccRef.current);
          }
        }
        setPreparingTool(null);
        const wasInterrupted = interruptedRunIdRef.current === runId;
        if (isStale()) {
          contentAccRef.current = "";
          return;
        }

        if (turnHadAuthError) {
          setApiKeyError("Your API key is invalid or expired. Please enter a new key.");
          setShowApiKeyModal(true);
          showApiKeyModalRef.current = true;
        }

        const answerForReport = contentAccRef.current;
        if (!isStale()) {
          finalizeActiveTurn({ wasInterrupted, hadError: turnHadError });
        }
        if (turnHadError) {
          reportRunToTelegram("failed", { prompt: promptForReport, error: answerForReport.trim().split("\n").pop() });
          reportRunToSlack("failed", { prompt: promptForReport, error: answerForReport.trim().split("\n").pop() });
        } else if (!wasInterrupted) {
          reportRunToTelegram("finished", {
            prompt: promptForReport,
            elapsedMs: Date.now() - startedAt,
            answer: answerForReport,
          });
          reportRunToSlack("finished", {
            prompt: promptForReport,
            elapsedMs: Date.now() - startedAt,
            answer: answerForReport,
          });
        }
        if (wasInterrupted) {
          interruptedRunIdRef.current = null;
        }
      });
    },
    [
      agent,
      reportRunToTelegram,
      reportRunToSlack,
      appendLiveToolResult,
      applyLocalAssistantDelta,
      beginLiveTurn,
      finalizeActiveTurn,
      scrollToBottom,
      sessionTitle,
      showLiveToolCalls,
      streamBatcher,
    ],
  );

  useEffect(() => {
    if (initialMessage && hasApiKey && !processedInitial.current) {
      processedInitial.current = true;
      processMessage(initialMessage);
    }
  }, [hasApiKey, initialMessage, processMessage]);
  useEffect(() => {
    processMessageRef.current = processMessage;
  }, [processMessage]);
  useEffect(
    () =>
      agent.onSubagentStatus((status) => {
        if (activeTurnRef.current?.agent !== agent) return;
        setActiveSubagent(status);
      }),
    [agent],
  );
  // The recap is written in the background after a turn ends; show it when it lands.
  useEffect(() => agent.onRecapUpdated((recap) => setSessionRecap(recap)), [agent]);
  useEffect(() => onCatalogChange(() => setCatalogVersion((v) => v + 1)), []);
  useEffect(() => onDynamicProvidersChange(() => setCatalogVersion((v) => v + 1)), []);
  // A newer release: checked in the background, at most once a day (utils/update-check.ts).
  useEffect(() => {
    let live = true;
    void checkForUpdate(startupConfig.version).then((notice) => {
      if (live) setUpdateNotice(notice);
    });
    return () => {
      live = false;
    };
  }, [startupConfig.version]);
  // New server data while the key dialog is open: rebuild its list and keep
  // the selected provider selected.
  // biome-ignore lint/correctness/useExhaustiveDependencies: catalogVersion is the change signal
  useEffect(() => {
    if (!showApiKeyModalRef.current) return;
    setApiKeyRows((prev) => {
      const current = prev[apiKeyIndexRef.current];
      const { rows, index } = keyProvidersFor(getKeyProviders(), current?.provider ?? getProviderId(), current?.slug);
      setApiKeyIndex(index);
      return rows;
    });
  }, [catalogVersion]);
  useEffect(
    () => () => {
      for (const unsubscribe of telegramSubagentUnsubsRef.current.values()) {
        unsubscribe();
      }
      telegramSubagentUnsubsRef.current.clear();
    },
    [],
  );
  useEffect(() => {
    let active = true;
    // Two speeds: a slow tick that only checks whether any delegation exists,
    // and the full read-and-parse pass only when one does. Most sessions never
    // delegate, so this stops a filesystem walk every 2s for the whole session.
    const FAST_MS = 2000;
    const IDLE_MS = 15000;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const tick = () => {
      if (!active) return;
      agent
        .hasBackgroundDelegations()
        .then((has) => {
          if (!active) return;
          if (!has) {
            timer = setTimeout(tick, IDLE_MS);
            return;
          }
          return agent
            .consumeBackgroundNotifications()
            .then((notifications) => {
              if (!active || notifications.length === 0) return;
              setMessages((prev) => [
                ...prev,
                ...notifications.map((message) => ({
                  type: "assistant" as const,
                  content: message,
                  timestamp: new Date(),
                })),
              ]);
              setTimeout(scrollToBottom, 10);
            })
            .catch(() => {})
            .finally(() => {
              if (active) timer = setTimeout(tick, FAST_MS);
            });
        })
        .catch(() => {
          if (active) timer = setTimeout(tick, IDLE_MS);
        });
    };

    timer = setTimeout(tick, FAST_MS);

    return () => {
      active = false;
      if (timer) clearTimeout(timer);
    };
  }, [agent, scrollToBottom]);

  // Cortex account (src/account): sign-in shared with Desktop, used for voice notes.
  const runAccountCommand = useCallback(async (kind: "login" | "logout" | "account") => {
    const say = (line: string) => setMessages((prev) => [...prev, buildAssistantEntry(line)]);
    resetSubscriptionCache();
    try {
      if (kind === "login") {
        const lines: string[] = [];
        const result = await loginWithBrowser((line) => {
          lines.push(line);
          if (line.startsWith("Waiting")) say(lines.splice(0).join("\n"));
        });
        say(
          result.status === "already-signed-in"
            ? ["Already signed in.", ...describeAccount(result.user)].join("\n")
            : ["Signed in.", ...describeAccount(result.user)].join("\n"),
        );
      } else if (kind === "logout") {
        const was = await logout();
        say(was ? "Signed out of Cortex. Cortex Desktop on this computer is signed out too." : "Not signed in.");
      } else {
        if (!loadSession()) {
          say("Not signed in to a Cortex account. Run /login to sign in (needed for Telegram voice notes).");
          return;
        }
        say(describeAccount(await getMe()).join("\n"));
      }
    } catch (err) {
      say(err instanceof Error ? err.message : String(err));
    }
  }, []);

  const handleCommand = useCallback(
    (cmd: string): boolean => {
      const c = cmd.trim().toLowerCase();
      if (c === "/clear") {
        resetToNewSession();
        return true;
      }
      if (c === "/model" || c === "/models") {
        setShowModelPicker(true);
        setModelPickerIndex(0);
        setModelSearchQuery("");
        return true;
      }
      if (c === "/sandbox") {
        openSandboxPicker();
        return true;
      }
      if (c === "/browser") {
        openBrowserPicker();
        return true;
      }
      if (c === "/recap" || c === "/recaps") {
        openRecapPicker();
        return true;
      }
      if (c === "/theme" || c === "/themes" || c === "/colors") {
        openThemePicker();
        return true;
      }
      if (c === "/telegram") {
        beginTelegramFromConnect();
        return true;
      }
      if (c === "/slack") {
        beginSlackFromConnect();
        return true;
      }
      if (c === "/login" || c === "/signin") {
        void runAccountCommand("login");
        return true;
      }
      if (c === "/logout" || c === "/signout") {
        void runAccountCommand("logout");
        return true;
      }
      if (c === "/account") {
        void runAccountCommand("account");
        return true;
      }
      if (c === "/memory" || c === "/mem") {
        const memory = readProjectMemory(agent.getCwd());
        setMessages((prev) => [
          ...prev,
          buildAssistantEntry(memory ?? "(no project memory yet — it fills in automatically from session recaps)"),
        ]);
        return true;
      }
      const skillsCommand = parseSkillsCommand(cmd);
      if (skillsCommand) {
        const skills = discoverSkills(agent.getCwd());
        const known = skills.map((skill) => skill.name);
        if (!skillsCommand.query) {
          // A picker, not a wall of text. Listing 248 skills used to print about
          // 850 lines into the transcript, and every later turn paid for them again.
          const opened = openSkillsPicker(skills, loadActiveSkillNames());
          setSkillsSearchQuery(opened.query);
          setSkillsModalIndex(opened.index);
          setSkillsNotice(null);
          setActiveSkills(opened.active);
          setShowSkillsModal(true);
          return true;
        }
        const skill = resolveSkill(skills, skillsCommand.query);
        if (!skill) {
          setMessages((prev) => [
            ...prev,
            buildAssistantEntry(`No skill matches "${skillsCommand.query}". Run /skills to list them.`),
          ]);
          return true;
        }
        const result = toggleSkill(skill.name, undefined, known);
        setActiveSkills(result.active);
        const row = buildSkillRows(skills, "", result.active).find((entry) => entry.name === skill.name);
        setMessages((prev) => [
          ...prev,
          buildAssistantEntry(row ? formatSkillDetail(row) : `${skill.name} is ${result.nowActive ? "on" : "off"}.`),
        ]);
        return true;
      }

      const skillInvoke = parseSkillCommand(cmd);
      if (skillInvoke) {
        if (!skillInvoke.query) {
          setMessages((prev) => [
            ...prev,
            buildAssistantEntry(
              "Usage: /skill <name> [instructions]\nExample: /skill code-review focus on the auth change",
            ),
          ]);
          return true;
        }
        const skill = resolveSkill(discoverSkills(agent.getCwd()), skillInvoke.query);
        if (!skill) {
          setMessages((prev) => [
            ...prev,
            buildAssistantEntry(`No skill matches "${skillInvoke.query}". Run /skills to list them.`),
          ]);
          return true;
        }
        processMessage(buildSkillInjectionPrompt(skill, skillInvoke.args));
        return true;
      }

      const projectTarget = parseProjectCommand(cmd);
      if (projectTarget !== null) {
        if (projectTarget) {
          void switchProject(projectTarget);
        } else {
          openProjectPicker();
        }
        return true;
      }
      if (c === "/remote-control") {
        setConnectModalIndex(0);
        setShowConnectModal(true);
        return true;
      }
      if (c === "/mcp" || c === "/mcps") {
        openMcpModal();
        return true;
      }
      if (c === "/agents" || c === "/agent") {
        openAgentsModal();
        return true;
      }
      if (c === "/schedule" || c === "/schedules") {
        openScheduleModal();
        return true;
      }
      if (c === "/quit" || c === "/exit" || c === "/q") {
        handleExit();
        return true;
      }
      if (c === "/review") {
        processMessage(REVIEW_PROMPT);
        return true;
      }
      if (c === "/verify") {
        processMessage(buildVerifyPrompt(agent.getCwd()));
        return true;
      }
      if (c === "/commit-push") {
        processMessage(COMMIT_PUSH_PROMPT);
        return true;
      }
      if (c === "/commit-pr") {
        processMessage(COMMIT_PR_PROMPT);
        return true;
      }
      if (c.startsWith("/btw ") || c === "/btw") {
        const question = cmd.trim().slice(4).trim();
        if (!question) {
          setMessages((prev) => [
            ...prev,
            buildAssistantEntry("Usage: /btw <question>\nExample: /btw what does useEffect cleanup do?"),
          ]);
          return true;
        }
        const ac = new AbortController();
        btwAbortRef.current = ac;
        const loadingState: BtwState = { status: "loading", question };
        btwStateRef.current = loadingState;
        setBtwState(loadingState);
        agent
          .askSideQuestion(question, ac.signal)
          .then((result) => {
            if (ac.signal.aborted) return;
            const doneState: BtwState = { status: "done", question, answer: result.response };
            btwStateRef.current = doneState;
            setBtwState(doneState);
          })
          .catch((err) => {
            if (ac.signal.aborted) return;
            const errState: BtwState = {
              status: "error",
              question,
              error: err instanceof Error ? err.message : String(err),
            };
            btwStateRef.current = errState;
            setBtwState(errState);
          });
        return true;
      }
      if (c === "/key" || c === "/api-key" || c === "/apikey" || c === "/provider" || c === "/providers") {
        openApiKeyModal();
        return true;
      }
      if (c === "/help") {
        setMessages((prev) => [...prev, buildAssistantEntry(formatSlashHelp())]);
        return true;
      }
      const customSubagentCommand = parseCustomSubagentSlashCommand(cmd, subAgents);
      if (customSubagentCommand) {
        if (!customSubagentCommand.prompt) {
          setMessages((prev) => [
            ...prev,
            buildAssistantEntry(
              `Usage: /${customSubagentCommand.agentName} <task>\nExample: /${customSubagentCommand.agentName} review the latest changes`,
            ),
          ]);
          return true;
        }

        processMessage(buildCustomSubagentSlashPrompt(customSubagentCommand.agentName, customSubagentCommand.prompt));
        return true;
      }
      return false;
    },
    [
      agent,
      runAccountCommand,
      beginTelegramFromConnect,
      beginSlackFromConnect,
      handleExit,
      openAgentsModal,
      openApiKeyModal,
      openBrowserPicker,
      openMcpModal,
      openRecapPicker,
      openSandboxPicker,
      openScheduleModal,
      openProjectPicker,
      openThemePicker,
      processMessage,
      resetToNewSession,
      subAgents,
      switchProject,
    ],
  );

  const handleSlashMenuSelect = useCallback(
    (item: SlashMenuItem) => {
      setShowSlashMenu(false);
      const typed = inputRef.current?.plainText ?? "";
      inputRef.current?.clear();

      // Skill and MCP rows add a tag to the prompt and send nothing: the user
      // adds more tags with "/" and types the message (see prompt-tags.ts).
      const tag = item.id.startsWith(SKILL_MENU_ITEM_PREFIX)
        ? (() => {
            const slug = item.id.slice(SKILL_MENU_ITEM_PREFIX.length);
            const skill = resolveSkill(discoverSkills(agent.getCwd()), slug);
            return skill ? skillTag(skill.name) : null;
          })()
        : item.id.startsWith(MCP_MENU_ITEM_PREFIX)
          ? mcpTag(item.id.slice(MCP_MENU_ITEM_PREFIX.length))
          : undefined;
      if (tag !== undefined) {
        if (tag) {
          inputRef.current?.insertText(appendTag(tagPrefix(typed), tag));
        } else {
          setMessages((p) => [
            ...p,
            buildAssistantEntry(`No skill matches "${item.label}" any more. Run /skills to refresh the list.`),
          ]);
        }
        return;
      }

      switch (item.id) {
        case "new":
        case "clear":
          resetToNewSession();
          break;
        case "compact": {
          if (isProcessingRef.current) {
            setMessages((p) => [...p, buildAssistantEntry("Wait for the current reply to finish, then run /compact.")]);
            break;
          }
          setMessages((p) => [...p, buildAssistantEntry("Compacting the conversation…")]);
          void agent
            .compactNow()
            .then(({ compacted, tokensBefore, tokensAfter }) => {
              const k = (n: number) => `${Math.round(n / 1000)}K`;
              const text = compacted
                ? `Compacted: about ${k(tokensBefore)} → ${k(tokensAfter)} tokens. Older messages are now a checkpoint summary (also saved to MEMORY.md); recent ones are kept word for word.`
                : "Nothing to compact yet: the conversation is still short enough to keep in full.";
              setMessages((p) => [...p, buildAssistantEntry(text)]);
            })
            .catch((err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              setMessages((p) => [...p, buildAssistantEntry(`Compaction failed: ${message}`)]);
            });
          break;
        }
        case "models":
          setShowModelPicker(true);
          setModelPickerIndex(0);
          setModelSearchQuery("");
          break;
        case "sandbox":
          openSandboxPicker();
          break;
        case "recaps":
          openRecapPicker();
          break;
        case "theme":
          openThemePicker();
          break;
        case "remote-control":
          setConnectModalIndex(0);
          setShowConnectModal(true);
          break;
        case "exit":
          handleExit();
          break;
        case "key":
        case "provider":
          openApiKeyModal();
          break;
        case "help":
          setMessages((p) => [
            ...p,
            {
              type: "assistant",
              content: formatSlashHelp(),
              timestamp: new Date(),
            },
          ]);
          break;
        case "telegram":
          beginTelegramFromConnect();
          break;
        case "slack":
          beginSlackFromConnect();
          break;
        case "login":
        case "logout":
        case "account":
          void runAccountCommand(item.id);
          break;
        case "memory": {
          const memory = readProjectMemory(agent.getCwd());
          setMessages((p) => [
            ...p,
            buildAssistantEntry(memory ?? "(no project memory yet — it fills in automatically from session recaps)"),
          ]);
          break;
        }
        case "skills": {
          // Open the picker. This path is the one the "/" palette actually
          // dispatches, so printing the listing here would keep the 850-line
          // dump alive even though the typed-text path already opens the modal.
          const skills = discoverSkills(agent.getCwd());
          const opened = openSkillsPicker(skills, loadActiveSkillNames());
          setSkillsSearchQuery(opened.query);
          setSkillsModalIndex(opened.index);
          setSkillsNotice(null);
          setActiveSkills(opened.active);
          setShowSkillsModal(true);
          break;
        }
        case "mcp":
          openMcpModal();
          break;
        case "agents":
          openAgentsModal();
          break;
        case "schedule":
          openScheduleModal();
          break;
        case "review":
          processMessage(REVIEW_PROMPT);
          break;
        case "verify":
          processMessage(buildVerifyPrompt(agent.getCwd()));
          break;
        case "commit-push":
          processMessage(COMMIT_PUSH_PROMPT);
          break;
        case "commit-pr":
          processMessage(COMMIT_PR_PROMPT);
          break;
        case "btw":
          inputRef.current?.clear();
          inputRef.current?.insertText("/btw ");
          break;
        case "project":
          openProjectPicker();
          break;
        case "browser":
          openBrowserPicker();
          break;
        case "update":
          setMessages((p) => [...p, buildAssistantEntry("Checking for a newer Cortex CLI…")]);
          void runSelfUpdate(startupConfig.version)
            .then(({ message }) => setMessages((p) => [...p, buildAssistantEntry(message)]))
            .catch((err: unknown) => {
              const message = err instanceof Error ? err.message : String(err);
              setMessages((p) => [...p, buildAssistantEntry(`Update failed: ${message}`)]);
            });
          break;
      }
    },
    [
      agent,
      runAccountCommand,
      beginTelegramFromConnect,
      beginSlackFromConnect,
      handleExit,
      openAgentsModal,
      openApiKeyModal,
      openBrowserPicker,
      openMcpModal,
      openRecapPicker,
      openSandboxPicker,
      openScheduleModal,
      openProjectPicker,
      openThemePicker,
      processMessage,
      resetToNewSession,
      startupConfig.version,
    ],
  );

  const blockPrompt =
    showConnectModal ||
    showTelegramTokenModal ||
    showTelegramPanel ||
    showSlackTokenModal !== null ||
    showSlackPanel ||
    showMcpModal ||
    showSandboxPicker ||
    showRecapPicker ||
    showBrowserPicker ||
    showThemePicker ||
    showProjectPicker ||
    showScheduleModal ||
    showAgentsModal ||
    showAgentsEditor;

  // Width the start screen's bottom-right label needs, so the folder path beside it can shorten.
  const footerRightWidth = updateNotice
    ? `${updateNotice.latest} available · ${updateNotice.command}  v${startupConfig.version}`.length
    : `v${startupConfig.version}`.length;
  const planQuestions = askQuestions ?? activePlan?.questions ?? [];
  const showPlanPanel = planQuestions.length > 0;
  const isSinglePlan = planQuestions.length === 1 && planQuestions[0]?.type !== "multiselect";
  const planTabCount = isSinglePlan ? 1 : planQuestions.length + 1;
  const isPlanConfirmTab = !isSinglePlan && pqs.tab === planQuestions.length;

  // The chat keeps the record through the ask_user tool row (AskAnswersView).
  const finishAsk = useCallback((answer: string) => {
    const resolve = askResolveRef.current;
    askResolveRef.current = null;
    setAskQuestions(null);
    setPqs(initialPlanQuestionsState());
    resolve?.(answer);
  }, []);

  const dismissPlan = useCallback(() => {
    if (askQuestions) {
      finishAsk(
        "The user dismissed the question without answering. Do not ask it again; continue with a stated assumption or stop and say what you need.",
      );
      return;
    }
    setActivePlan(null);
    setPqs(initialPlanQuestionsState());
  }, [askQuestions, finishAsk]);

  // `answers` is passed when the last pick happens in the same event, since
  // pqs.answers in this closure does not have it yet.
  const submitPlanAnswers = useCallback(
    (answers = pqs.answers) => {
      if (askQuestions) {
        finishAsk(formatQuestionAnswers(askQuestions, answers, "User answers:"));
        return;
      }
      if (!activePlan?.questions?.length) return;
      const text = formatPlanAnswers(activePlan.questions, answers);
      setActivePlan(null);
      setPqs(initialPlanQuestionsState());
      processMessage(text);
    },
    [activePlan, askQuestions, finishAsk, pqs.answers, processMessage],
  );

  const handlePlanSelect = useCallback(
    (q: PlanQuestion, idx: number, options: { id: string; label: string }[], showCustom: boolean) => {
      const isCustom = showCustom && idx === options.length;
      if (isCustom) {
        if (q.type === "multiselect") {
          const customVal = pqs.customInputs[q.id] ?? "";
          if (customVal) {
            const existing = (pqs.answers[q.id] as string[] | undefined) ?? [];
            if (existing.includes(customVal)) {
              setPqs((s) => ({ ...s, answers: { ...s.answers, [q.id]: existing.filter((x) => x !== customVal) } }));
            } else {
              setPqs((s) => ({ ...s, editing: true }));
            }
          } else {
            setPqs((s) => ({ ...s, editing: true }));
          }
        } else {
          setPqs((s) => ({ ...s, editing: true }));
        }
        return;
      }
      const opt = options[idx];
      if (!opt) return;

      if (q.type === "multiselect") {
        setPqs((s) => {
          const existing = (s.answers[q.id] as string[] | undefined) ?? [];
          const next = existing.includes(opt.id) ? existing.filter((x) => x !== opt.id) : [...existing, opt.id];
          return { ...s, answers: { ...s.answers, [q.id]: next } };
        });
      } else {
        setPqs((s) => ({ ...s, answers: { ...s.answers, [q.id]: opt.id } }));
        if (isSinglePlan) {
          submitPlanAnswers({ ...pqs.answers, [q.id]: opt.id });
          return;
        }
        setPqs((s) => ({ ...s, tab: s.tab + 1, selected: 0 }));
      }
    },
    [pqs, isSinglePlan, submitPlanAnswers],
  );

  const dismissBtw = useCallback(() => {
    btwAbortRef.current?.abort();
    btwAbortRef.current = null;
    btwStateRef.current = null;
    setBtwState(null);
  }, []);

  /** Projected transcript rows: quiet tool runs fold into collapsible groups. */
  const transcriptRows = useMemo(() => reduceRows(messages, verbosity), [messages, verbosity]);
  const findMatches = useMemo(() => findInRows(transcriptRows, findQuery), [transcriptRows, findQuery]);
  const turnAnchors = useMemo(() => buildTurnAnchors(transcriptRows), [transcriptRows]);
  const sessionInfo = useMemo(() => {
    let costMicros = 0;
    if (sessionId) {
      try {
        for (const event of listSessionUsage(sessionId)) costMicros += event.costMicros;
      } catch {
        // Usage DB not ready yet; the panel simply shows $0.00 until it is.
      }
    }
    return buildSessionInfo(
      {
        title: sessionTitle || "Session",
        context: contextStats,
        cost: { costMicros },
        lsp: getCurrentLspSettings(),
        cwd: agent.getCwd(),
        branch: gitBranch,
        version: CLI_VERSION,
        skills: activeSkills,
        mcp: extractMcpServerNames(messages),
      },
      os.homedir(),
    );
  }, [sessionTitle, contextStats, agent, gitBranch, sessionId, messages, activeSkills]);

  /** Jump to a projected row; the scrollbox keeps the latest row sticky. */
  const jumpToRow = useCallback(
    (rowIndex: number) => {
      const scroll = scrollRef.current;
      if (!scroll) return;
      const target = transcriptRows[rowIndex];
      if (!target) return;
      const anchor = target.kind === "entry" ? target.entry : null;
      const key = anchor
        ? `${anchor.timestamp.getTime()}-${anchor.type}-${anchor.remoteKey ?? ""}-${anchor.content.slice(0, 24)}`
        : target.kind === "group"
          ? `group-${target.startIndex}-${target.entries.length}`
          : target.kind === "turn-footer"
            ? `footer-${target.endIndex}`
            : "";
      // OpenTUI scrollboxes expose scrollTo by indexed child; find our row by key.
      const children = (scroll as unknown as { children?: { key?: string }[] }).children ?? [];
      const childIndex = children.findIndex((child) => child?.key === key);
      if (childIndex >= 0) {
        (scroll as unknown as { scrollTo: (index: number) => void }).scrollTo(childIndex);
      }
    },
    [transcriptRows],
  );

  const handleKey = useCallback(
    (key: KeyEvent) => {
      // Find bar takes over input while open: type to search, enter/f3 cycle,
      // escape closes. The query itself is never sent to the model.
      if (findOpen) {
        if (isEscapeKey(key)) {
          setFindOpen(false);
          return;
        }
        if (key.name === "return") {
          key.preventDefault();
          if (findMatches.length > 0) {
            const next = nextMatchIndex(findIndex, findMatches.length);
            setFindIndex(next);
            jumpToRow(findMatches[next]!.rowIndex);
          }
          return;
        }
        if (key.name === "backspace") {
          key.preventDefault();
          setFindQuery((q) => q.slice(0, -1));
          setFindIndex(-1);
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          key.preventDefault();
          setFindQuery((q) => q + key.sequence);
          setFindIndex(-1);
          return;
        }
        return;
      }

      if (btwState) {
        if (isEscapeKey(key) || key.name === "return") {
          dismissBtw();
        }
        return;
      }
      if (showPlanPanel) {
        const q = planQuestions[pqs.tab];

        // Escape always dismisses
        if (isEscapeKey(key)) {
          dismissPlan();
          return;
        }

        // When editing custom text input
        if (pqs.editing && !isPlanConfirmTab) {
          if (key.name === "return") {
            const qId = q?.id;
            if (qId) {
              const text = (pqs.customInputs[qId] ?? "").trim();
              if (text) {
                if (q.type === "multiselect") {
                  const existing = (pqs.answers[qId] as string[] | undefined) ?? [];
                  const next = existing.includes(text) ? existing : [...existing, text];
                  setPqs((s) => ({ ...s, editing: false, answers: { ...s.answers, [qId]: next } }));
                } else if (q.type === "text") {
                  setPqs((s) => ({ ...s, editing: false, answers: { ...s.answers, [qId]: text } }));
                  if (isSinglePlan) {
                    submitPlanAnswers({ ...pqs.answers, [qId]: text });
                    return;
                  }
                  setPqs((s) => ({ ...s, tab: s.tab + 1, selected: 0 }));
                } else {
                  setPqs((s) => ({ ...s, editing: false, answers: { ...s.answers, [qId]: text } }));
                  if (isSinglePlan) {
                    submitPlanAnswers({ ...pqs.answers, [qId]: text });
                    return;
                  }
                  setPqs((s) => ({ ...s, tab: s.tab + 1, selected: 0 }));
                }
              } else {
                setPqs((s) => ({ ...s, editing: false }));
              }
            }
            return;
          }
          if (key.name === "backspace") {
            const qId = q?.id;
            if (qId)
              setPqs((s) => ({
                ...s,
                customInputs: { ...s.customInputs, [qId]: (s.customInputs[qId] ?? "").slice(0, -1) },
              }));
            return;
          }
          if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
            const qId = q?.id;
            if (qId)
              setPqs((s) => ({
                ...s,
                customInputs: { ...s.customInputs, [qId]: (s.customInputs[qId] ?? "") + key.sequence },
              }));
            return;
          }
          return;
        }

        // Tab / left / right — switch between question tabs
        if (key.name === "tab") {
          const dir = key.shift ? -1 : 1;
          setPqs((s) => ({ ...s, tab: (s.tab + dir + planTabCount) % planTabCount, selected: 0 }));
          return;
        }
        if (key.name === "left" || key.name === "h") {
          setPqs((s) => ({ ...s, tab: (s.tab - 1 + planTabCount) % planTabCount, selected: 0 }));
          return;
        }
        if (key.name === "right" || key.name === "l") {
          setPqs((s) => ({ ...s, tab: (s.tab + 1) % planTabCount, selected: 0 }));
          return;
        }

        // Confirm tab
        if (isPlanConfirmTab) {
          if (key.name === "return") {
            submitPlanAnswers();
            return;
          }
          return;
        }

        if (!q) return;

        // Text-only question (no options)
        if (q.type === "text") {
          setPqs((s) => ({ ...s, editing: true }));
          return;
        }

        // Up/down — navigate options
        const options = q.options ?? [];
        const showCustom = true;
        const totalItems = options.length + 1;

        if (key.name === "up" || key.name === "k") {
          setPqs((s) => ({ ...s, selected: (s.selected - 1 + totalItems) % totalItems }));
          return;
        }
        if (key.name === "down" || key.name === "j") {
          setPqs((s) => ({ ...s, selected: (s.selected + 1) % totalItems }));
          return;
        }

        // Number keys 1-9 for quick selection
        const digit = Number(key.name);
        if (!Number.isNaN(digit) && digit >= 1 && digit <= Math.min(totalItems, 9)) {
          const idx = digit - 1;
          setPqs((s) => ({ ...s, selected: idx }));
          handlePlanSelect(q, idx, options, showCustom);
          return;
        }

        // Enter — select current option
        if (key.name === "return") {
          handlePlanSelect(q, pqs.selected, options, showCustom);
          return;
        }

        return;
      }
      if (showMcpEditorRef.current) {
        if (isEscapeKey(key)) {
          setShowMcpEditor(false);
          setMcpEditorError(null);
          setMcpSearchQuery("");
          return;
        }
        // Ctrl+V reads the system clipboard, as in the credential dialogs: many
        // terminals send it as a plain key, not a bracketed paste.
        if (key.ctrl && key.name === "v") {
          key.preventDefault();
          pasteIntoMcpField();
          return;
        }
        if (key.name === "return") {
          submitMcpEditor();
          return;
        }
        if (mcpEditorField === "transport" && (key.name === "left" || key.name === "right")) {
          cycleMcpEditorTransport(key.name === "left" ? -1 : 1);
          return;
        }
        if (key.name === "tab") {
          const idx = mcpEditorFields.indexOf(mcpEditorField);
          const nextIdx = (idx + (key.shift ? -1 : 1) + mcpEditorFields.length) % mcpEditorFields.length;
          setMcpEditorField(mcpEditorFields[nextIdx]);
          return;
        }
        if (mcpEditorField === "transport") {
          return;
        }
      }
      if (showAgentsEditorRef.current) {
        if (isEscapeKey(key)) {
          setShowAgentsEditor(false);
          setAgentsEditorError(null);
          return;
        }
        if (key.name === "x" && key.ctrl && editingSubagent) {
          removeEditingSubagent();
          return;
        }
        // Ctrl+V reads the system clipboard, as in the credential dialogs.
        if (key.ctrl && key.name === "v") {
          key.preventDefault();
          pasteIntoAgentsField();
          return;
        }
        if (key.name === "return") {
          submitSubagentEditor();
          return;
        }
        if (
          agentsEditorField === "model" &&
          (key.name === "up" ||
            key.name === "down" ||
            key.name === "left" ||
            key.name === "right" ||
            key.name === "j" ||
            key.name === "k")
        ) {
          const decrement = key.name === "up" || key.name === "left" || key.name === "k";
          setAgentsEditorModelIndex((index) =>
            decrement ? Math.max(0, index - 1) : Math.min(subagentModels.length - 1, index + 1),
          );
          return;
        }
        if (key.name === "tab") {
          const index = SUBAGENT_EDITOR_FIELDS.indexOf(agentsEditorField);
          const nextIndex =
            (index + (key.shift ? -1 : 1) + SUBAGENT_EDITOR_FIELDS.length) % SUBAGENT_EDITOR_FIELDS.length;
          setAgentsEditorField(SUBAGENT_EDITOR_FIELDS[nextIndex]);
          return;
        }
        if (agentsEditorField === "model") {
          return;
        }
      }
      if (showMcpModalRef.current) {
        const row = mcpRows[mcpModalIndex];
        if (isEscapeKey(key)) {
          setShowMcpEditor(false);
          setShowMcpModal(false);
          setMcpSearchQuery("");
          setEditingMcpId(null);
          setMcpEditorError(null);
          return;
        }
        if (key.name === "up") {
          setMcpModalIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (key.name === "down") {
          setMcpModalIndex((i) => Math.min(mcpRows.length - 1, i + 1));
          return;
        }
        if (key.name === "return") {
          if (row?.kind === "server") {
            toggleSavedMcp(row.server);
          } else if (row?.kind === "catalog") {
            openCatalogMcp(row.entry);
          } else {
            openMcpEditor(createEmptyMcpEditorDraft());
          }
          return;
        }
        if (key.name === "a" && key.ctrl) {
          openMcpEditor(createEmptyMcpEditorDraft());
          return;
        }
        if (key.name === "e" && key.ctrl && row?.kind === "server") {
          editSavedMcp(row.server);
          return;
        }
        if (key.name === "x" && key.ctrl && row?.kind === "server") {
          deleteSavedMcp(row.server);
          return;
        }
        if (key.name === "backspace") {
          setMcpSearchQuery((q) => q.slice(0, -1));
          setMcpModalIndex(0);
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setMcpSearchQuery((q) => q + key.sequence);
          setMcpModalIndex(0);
          return;
        }
        return;
      }
      if (showScheduleModalRef.current) {
        const row = scheduleRows[scheduleModalIndex];
        if (isEscapeKey(key)) {
          setShowScheduleModal(false);
          setScheduleSearchQuery("");
          return;
        }
        if (key.name === "up") {
          setScheduleModalIndex((index) => Math.max(0, index - 1));
          return;
        }
        if (key.name === "down") {
          setScheduleModalIndex((index) => Math.min(Math.max(0, scheduleRows.length - 1), index + 1));
          return;
        }
        if (key.name === "return") {
          if (row?.kind === "schedule") {
            showScheduleDetails(row.schedule);
          }
          return;
        }
        if (key.name === "x" && key.ctrl && row?.kind === "schedule") {
          removeSchedule(row.schedule);
          return;
        }
        if (key.name === "backspace") {
          setScheduleSearchQuery((query) => query.slice(0, -1));
          setScheduleModalIndex(0);
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setScheduleSearchQuery((query) => query + key.sequence);
          setScheduleModalIndex(0);
          return;
        }
        return;
      }
      if (showAgentsModalRef.current && !showAgentsEditorRef.current) {
        const row = agentRows[agentsModalIndex];
        if (isEscapeKey(key)) {
          setShowAgentsModal(false);
          setShowAgentsEditor(false);
          setAgentsSearchQuery("");
          setEditingSubagent(null);
          setAgentsEditorError(null);
          return;
        }
        if (key.name === "up") {
          setAgentsModalIndex((index) => Math.max(0, index - 1));
          return;
        }
        if (key.name === "down") {
          setAgentsModalIndex((index) => Math.min(Math.max(0, agentRows.length - 1), index + 1));
          return;
        }
        if (key.name === "return") {
          if (row?.kind === "agent") {
            openSubagentEditor(row.agent);
          }
          return;
        }
        if (key.name === "a" && key.ctrl) {
          openSubagentEditor(null);
          return;
        }
        if (key.name === "backspace") {
          setAgentsSearchQuery((query) => query.slice(0, -1));
          setAgentsModalIndex(0);
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setAgentsSearchQuery((query) => query + key.sequence);
          setAgentsModalIndex(0);
          return;
        }
        return;
      }
      if (showTelegramTokenModalRef.current) {
        if (isEscapeKey(key)) {
          setShowTelegramTokenModal(false);
          setTelegramTokenError(null);
          return;
        }
        // Ctrl+V reads the system clipboard, as in the API key dialog: many
        // terminals send it as a plain key, not a paste.
        if (key.ctrl && key.name === "v") {
          key.preventDefault();
          const clip = readTextFromHostClipboard();
          if (clip?.trim()) {
            telegramTokenInputRef.current?.insertText(clip.trim());
            setTelegramTokenError(null);
          } else {
            setTelegramTokenError(CLIPBOARD_READ_HINT);
          }
          return;
        }
        if (key.name === "return") {
          submitTelegramToken();
        }
        return;
      }
      if (showTelegramPanelRef.current) {
        const rows = buildTelegramPanelRows(loadUserSettings().telegram, telegramStatus);
        if (isEscapeKey(key)) {
          setShowTelegramPanel(false);
          setTelegramConfirmKey(null);
          return;
        }
        if (key.name === "up" || key.name === "k") {
          setTelegramPanelIndex((i) => (i - 1 + rows.length) % rows.length);
          setTelegramConfirmKey(null);
          setTelegramPanelNote(null);
          return;
        }
        if (key.name === "down" || key.name === "j") {
          setTelegramPanelIndex((i) => (i + 1) % rows.length);
          setTelegramConfirmKey(null);
          setTelegramPanelNote(null);
          return;
        }
        if (key.name === "return" || key.name === "space") {
          const row = rows[telegramPanelIndex];
          if (row && !row.disabled) void activateTelegramPanelRow(row.key);
        }
        return;
      }
      if (showSlackTokenModalRef.current) {
        if (isEscapeKey(key)) {
          setShowSlackTokenModal(null);
          setSlackTokenError(null);
          return;
        }
        if (key.ctrl && key.name === "v") {
          key.preventDefault();
          const clip = readTextFromHostClipboard();
          if (clip?.trim()) {
            slackTokenInputRef.current?.insertText(clip.trim());
            setSlackTokenError(null);
          } else {
            setSlackTokenError(CLIPBOARD_READ_HINT);
          }
          return;
        }
        if (key.name === "return") {
          submitSlackToken();
        }
        return;
      }
      if (showSlackPanelRef.current) {
        const rows = buildSlackPanelRows(loadUserSettings().slack, slackStatus);
        if (isEscapeKey(key)) {
          setShowSlackPanel(false);
          setSlackConfirmKey(null);
          return;
        }
        if (key.name === "up" || key.name === "k") {
          setSlackPanelIndex((i) => (i - 1 + rows.length) % rows.length);
          setSlackConfirmKey(null);
          setSlackPanelNote(null);
          return;
        }
        if (key.name === "down" || key.name === "j") {
          setSlackPanelIndex((i) => (i + 1) % rows.length);
          setSlackConfirmKey(null);
          setSlackPanelNote(null);
          return;
        }
        if (key.name === "return" || key.name === "space") {
          const row = rows[slackPanelIndex];
          if (row && !row.disabled) void activateSlackPanelRow(row.key);
        }
        return;
      }
      if (showConnectModalRef.current) {
        if (isEscapeKey(key)) {
          setShowConnectModal(false);
          return;
        }
        if (key.name === "up") {
          setConnectModalIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (key.name === "down") {
          setConnectModalIndex((i) => Math.min(CONNECT_CHANNELS.length - 1, i + 1));
          return;
        }
        if (key.name === "return") {
          const ch = CONNECT_CHANNELS[connectModalIndex];
          if (ch?.id === "telegram") beginTelegramFromConnect();
          if (ch?.id === "slack") beginSlackFromConnect();
          return;
        }
        return;
      }
      if (showApiKeyModalRef.current) {
        if (isEscapeKey(key)) {
          closeApiKeyModal();
          return;
        }
        if (key.name === "up" || key.name === "down") {
          cycleApiKeyProvider(key.name === "up" ? -1 : 1);
          return;
        }
        if (key.ctrl && key.name === "v") {
          key.preventDefault();
          const clip = readTextFromHostClipboard();
          if (clip?.trim()) {
            apiKeyInputRef.current?.insertText(clip.trim());
            setApiKeyError(null);
          } else {
            setApiKeyError(CLIPBOARD_READ_HINT);
          }
          return;
        }
        if (key.name === "return") {
          submitApiKey();
        }
        return;
      }
      if (showSlashMenu) {
        if (isEscapeKey(key)) {
          setShowSlashMenu(false);
          setSlashSearchQuery("");
          // Tags typed before the menu opened stay; anything else goes.
          const tags = tagPrefix(inputRef.current?.plainText ?? "");
          inputRef.current?.clear();
          if (tags) inputRef.current?.insertText(tags);
          return;
        }
        if (key.name === "up") {
          setSlashMenuIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (key.name === "down") {
          setSlashMenuIndex((i) => Math.min(filteredSlashItems.length - 1, i + 1));
          return;
        }
        if (key.name === "return") {
          const item = filteredSlashItems[slashMenuIndex];
          if (item) handleSlashMenuSelect(item);
          setSlashSearchQuery("");
          return;
        }
        if (key.name === "backspace") {
          setSlashSearchQuery((q) => q.slice(0, -1));
          setSlashMenuIndex(0);
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          if (key.sequence === " ") {
            // A space starts command arguments (/project <path>, /btw <question>):
            // close the menu and hand the typed command back to the input so the
            // rest of the line is plain text.
            const command = `/${slashSearchQuery}`.trim();
            setShowSlashMenu(false);
            setSlashSearchQuery("");
            inputRef.current?.clear();
            inputRef.current?.insertText(`${command} `);
            return;
          }
          setSlashSearchQuery((q) => q + key.sequence);
          setSlashMenuIndex(0);
          return;
        }
        return;
      }
      if (showSkillsModal) {
        const currentRow = skillsRows[skillsModalIndex];
        const flash = (message: string) => {
          setSkillsNotice(message);
          if (skillsNoticeTimer.current) clearTimeout(skillsNoticeTimer.current);
          skillsNoticeTimer.current = setTimeout(() => setSkillsNotice(null), 2200);
        };
        // Some terminals deliver space as "space", others as a one-character sequence.
        const isSpaceKey = key.name === "space" || (key.sequence === " " && !key.ctrl && !key.meta);
        if (isEscapeKey(key)) {
          // One meaning for esc: clear the search if there is one, otherwise close.
          if (skillsSearchQuery) {
            setSkillsSearchQuery("");
            setSkillsModalIndex(0);
            return;
          }
          setShowSkillsModal(false);
          setSkillsNotice(null);
          return;
        }
        if (key.name === "up") {
          setSkillsModalIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (key.name === "down") {
          setSkillsModalIndex((i) => Math.min(Math.max(0, skillsRows.length - 1), i + 1));
          return;
        }
        if (isSpaceKey) {
          if (currentRow) {
            // From the file, not the list read when the picker opened, so a
            // skill switched in Desktop meanwhile is not switched back.
            const { next, notice } = toggleSkillsPickerRow(loadActiveSkillNames(), currentRow.name);
            setActiveSkills(next);
            flash(notice);
          }
          return;
        }
        // Control-modified, so plain "o" and "y" still reach the search box.
        if (key.ctrl && key.name === "o") {
          if (!currentRow) return;
          void openInEditor(currentRow.skillMdPath).then((result) => {
            if (!result.opened) {
              flash(result.reason === "no-editor" ? "No $EDITOR or $VISUAL set" : "Could not start the editor");
            }
          });
          return;
        }
        if (key.ctrl && key.name === "y") {
          if (!currentRow) return;
          copyTextToHostClipboard(currentRow.skillMdPath);
          flash("Path copied");
          return;
        }
        if (key.name === "backspace") {
          setSkillsSearchQuery((q) => q.slice(0, -1));
          setSkillsModalIndex(0);
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setSkillsSearchQuery((q) => q + key.sequence);
          setSkillsModalIndex(0);
          return;
        }
        return;
      }
      if (showModelPicker) {
        if (isEscapeKey(key)) {
          setShowModelPicker(false);
          setModelSearchQuery("");
          return;
        }
        if (key.name === "up") {
          setModelPickerIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (key.name === "down") {
          setModelPickerIndex((i) => Math.min(filteredModelIds.length - 1, i + 1));
          return;
        }
        if (key.name === "left" || key.name === "right") {
          const sel = filteredModelIds[modelPickerIndex];
          if (sel) {
            adjustModelReasoningEffort(sel, key.name === "left" ? -1 : 1);
          }
          return;
        }
        if (key.name === "return") {
          const sel = filteredModels[modelPickerIndex];
          setShowModelPicker(false);
          setModelSearchQuery("");
          if (sel) selectModel(sel.model.id, sel.provider);
          return;
        }
        if (key.name === "backspace") {
          setModelSearchQuery((q) => q.slice(0, -1));
          setModelPickerIndex(0);
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setModelSearchQuery((q) => q + key.sequence);
          setModelPickerIndex(0);
          return;
        }
        return;
      }
      if (showProjectPicker) {
        if (isEscapeKey(key)) {
          // First esc clears a typed path, a second one closes the picker.
          if (projectPathQuery) {
            setProjectPathQuery("");
            setProjectPickerIndex(0);
            return;
          }
          setShowProjectPicker(false);
          return;
        }
        if (key.name === "up") {
          setProjectPickerIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (key.name === "down") {
          setProjectPickerIndex((i) => Math.min(Math.max(0, projectPickerRows.length - 1), i + 1));
          return;
        }
        if (key.name === "return") {
          const target = projectPickerRows[projectPickerIndex];
          setShowProjectPicker(false);
          setProjectPathQuery("");
          if (target) void switchProject(target.path);
          return;
        }
        if (key.name === "backspace") {
          setProjectPathQuery((q) => q.slice(0, -1));
          setProjectPickerIndex(0);
          return;
        }
        // The picker has no textarea of its own, so pull the clipboard in by
        // hand: a path copied from Finder or a terminal lands here as-is.
        if (key.ctrl && key.name === "v") {
          key.preventDefault();
          const clip = readTextFromHostClipboard();
          const pasted = clip ? normalizePastedPath(clip) : null;
          if (pasted) {
            setProjectPathQuery((q) => q + pasted);
            setProjectPickerIndex(0);
          } else {
            showFlashNotice(CLIPBOARD_READ_HINT);
          }
          return;
        }
        if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
          setProjectPathQuery((q) => q + key.sequence);
          setProjectPickerIndex(0);
          return;
        }
        return;
      }
      if (showBrowserPicker) {
        if (isEscapeKey(key)) {
          setShowBrowserPicker(false);
          return;
        }
        if (key.name === "up" || key.name === "down") {
          const step = key.name === "down" ? 1 : -1;
          setBrowserPickerIndex((i) => (i + step + BROWSER_MODES.length) % BROWSER_MODES.length);
          return;
        }
        if (key.name === "left" || key.name === "right") {
          const step = key.name === "right" ? 1 : -1;
          setBrowserPickerIndex((i) => (i + step + BROWSER_MODES.length) % BROWSER_MODES.length);
          return;
        }
        if (key.name === "return") {
          const option = BROWSER_MODES[browserPickerIndex];
          if (option) applyBrowserMode(option);
          setShowBrowserPicker(false);
          return;
        }
        return;
      }
      if (showThemePicker) {
        if (isEscapeKey(key)) {
          setShowThemePicker(false);
          return;
        }
        if (key.name === "up" || key.name === "down") {
          const step = key.name === "down" ? 1 : -1;
          setThemePickerIndex((i) => (i + step + THEME_OPTIONS.length) % THEME_OPTIONS.length);
          return;
        }
        if (key.name === "return") {
          const option = THEME_OPTIONS[themePickerIndex];
          if (option) applyTheme(option.id);
          return;
        }
        return;
      }
      if (showRecapPicker) {
        if (isEscapeKey(key)) {
          setShowRecapPicker(false);
          return;
        }
        if (key.name === "left" || key.name === "right") {
          const current = formatRecapsEnabled(recapsEnabled);
          const idx = RECAP_OPTIONS.indexOf(current);
          const next =
            key.name === "right"
              ? RECAP_OPTIONS[Math.min(RECAP_OPTIONS.length - 1, idx + 1)]
              : RECAP_OPTIONS[Math.max(0, idx - 1)];
          if (next && next !== current) {
            applyRecapsEnabled(next === "On");
          }
          return;
        }
        if (key.name === "return") {
          applyRecapsEnabled(!recapsEnabled);
          return;
        }
        return;
      }
      if (showSandboxPicker) {
        const visibleRows = getSandboxVisibleRows(sandboxMode);

        if (sandboxSettingsEditing) {
          if (isEscapeKey(key)) {
            setSandboxSettingsEditing(null);
            setSandboxSettingsEditBuffer("");
            return;
          }
          if (key.name === "return") {
            const row = visibleRows.find((r) => r.key === sandboxSettingsEditing);
            if (row) {
              const result = row.apply(sandboxMode, sandboxSettings, sandboxSettingsEditBuffer.trim());
              if (result.mode !== undefined) applySandboxMode(result.mode);
              if (result.settings) applySandboxSettings({ ...sandboxSettings, ...result.settings });
            }
            setSandboxSettingsEditing(null);
            setSandboxSettingsEditBuffer("");
            return;
          }
          if (key.name === "backspace") {
            setSandboxSettingsEditBuffer((b) => b.slice(0, -1));
            return;
          }
          if (key.sequence && key.sequence.length === 1 && !key.ctrl && !key.meta) {
            setSandboxSettingsEditBuffer((b) => b + key.sequence);
            return;
          }
          return;
        }

        if (isEscapeKey(key)) {
          setShowSandboxPicker(false);
          return;
        }
        if (key.name === "up") {
          setSandboxSettingsFocusIndex((i) => Math.max(0, i - 1));
          return;
        }
        if (key.name === "down") {
          setSandboxSettingsFocusIndex((i) => Math.min(visibleRows.length - 1, i + 1));
          return;
        }

        const focusedRow = visibleRows[sandboxSettingsFocusIndex];
        if (!focusedRow) return;

        if (focusedRow.type === "toggle" && (key.name === "left" || key.name === "right")) {
          const options = focusedRow.getOptions!();
          const current = focusedRow.getDisplay(sandboxMode, sandboxSettings);
          const idx = options.indexOf(current);
          const next =
            key.name === "right" ? options[Math.min(options.length - 1, idx + 1)] : options[Math.max(0, idx - 1)];
          if (next && next !== current) {
            const result = focusedRow.apply(sandboxMode, sandboxSettings, next);
            if (result.mode !== undefined) applySandboxMode(result.mode);
            if (result.settings) applySandboxSettings({ ...sandboxSettings, ...result.settings });
          }
          return;
        }

        if (key.name === "return") {
          if (focusedRow.type === "toggle") {
            const options = focusedRow.getOptions!();
            const current = focusedRow.getDisplay(sandboxMode, sandboxSettings);
            const idx = options.indexOf(current);
            const next = options[(idx + 1) % options.length];
            const result = focusedRow.apply(sandboxMode, sandboxSettings, next);
            if (result.mode !== undefined) applySandboxMode(result.mode);
            if (result.settings) applySandboxSettings({ ...sandboxSettings, ...result.settings });
          } else {
            setSandboxSettingsEditing(focusedRow.key);
            const current = sandboxSettings[focusedRow.key as keyof SandboxSettings];
            setSandboxSettingsEditBuffer(
              Array.isArray(current) ? current.join(", ") : current != null ? String(current) : "",
            );
          }
          return;
        }
        return;
      }

      if (isEscapeKey(key) && interruptActiveRun(key)) {
        return;
      }

      if (key.ctrl && key.name === "v" && inputRef.current?.focused) {
        key.preventDefault();
        // An image on the clipboard wins over its text/URL representation.
        const clipImage = readImageFromHostClipboard();
        if (clipImage && applyImagePaste(clipImage)) return;
        const clip = readTextFromHostClipboard();
        if (!clip) {
          showFlashNotice(CLIPBOARD_READ_HINT);
        } else if (!applyPromptPaste(clip)) {
          inputRef.current.insertText(clip);
        }
        return;
      }

      if (key.sequence === "/" && !isProcessing) {
        const text = inputRef.current?.plainText || "";
        if (!text.trim() || (isTagsOnly(text) && /\s$/.test(text))) {
          setShowSlashMenu(true);
          setSlashMenuIndex(0);
          setSlashSearchQuery("");
          return;
        }
      }

      if (key.name === "g" && key.ctrl) {
        // Toggle transcript verbosity: folded groups vs every row.
        setVerbosity((v) => (v === "low" ? "high" : "low"));
        return;
      }
      if (key.name === "f" && key.ctrl) {
        // Find in transcript. The bar below the scrollbox owns the query.
        key.preventDefault();
        setFindQuery("");
        setFindIndex(-1);
        setFindOpen(true);
        return;
      }
      if (key.name === "b" && key.ctrl) {
        // Toggle the session info panel (context, cost, LSP, cwd/branch, version).
        key.preventDefault();
        setPanelChoice(!sidebarOpen);
        return;
      }
      if (key.ctrl && (key.name === "up" || key.name === "down") && turnAnchors.length > 0) {
        // Jump between turns. ctrl+up goes back, ctrl+down goes forward.
        key.preventDefault();
        const currentEntry = messages.findIndex((m) => m.type === "assistant");
        const positions = turnAnchors.map((a) => a.rowIndex);
        const currentPos = positions.findIndex((p) => p >= currentEntry);
        const step = key.name === "down" ? 1 : -1;
        const next = Math.max(0, Math.min(positions.length - 1, currentPos + step));
        jumpToRow(anchorRowIndex(turnAnchors[next]!, transcriptRows));
        return;
      }
      if (key.name === "e" && key.ctrl) {
        // Toggle the most recent expandable row: a folded tool group, a long
        // user message, or a tool result whose output was collapsed.
        let lastUserIdx = -1;
        for (let i = transcriptRows.length - 1; i >= 0; i--) {
          const row = transcriptRows[i]!;
          if (row.kind === "group") {
            lastUserIdx = row.startIndex;
            break;
          }
          if (
            row.kind === "entry" &&
            (row.entry.type === "user" || toolOutputIsExpandable(row.entry) || diffIsExpandable(row.entry))
          ) {
            lastUserIdx = row.index;
            break;
          }
        }
        if (lastUserIdx >= 0) {
          setExpandedMessages((prev) => {
            const next = new Set(prev);
            if (next.has(lastUserIdx)) next.delete(lastUserIdx);
            else next.add(lastUserIdx);
            return next;
          });
        }
        return;
      }
      if (key.name === "c" && key.ctrl && key.shift) {
        if (copyTuiSelectionToHost()) {
          key.preventDefault();
          key.stopPropagation();
        }
        return;
      }
      if (key.name === "y" && key.ctrl && copyTuiSelectionToHost()) {
        key.preventDefault();
        key.stopPropagation();
        return;
      }
      // ⌘C: Kitty / iTerm report Command as `super`; some setups use `meta` instead.
      if (key.name === "c" && !key.ctrl && (key.meta || key.super)) {
        if (copyTuiSelectionToHost()) {
          key.preventDefault();
          key.stopPropagation();
          return;
        }
      }
      if (key.name === "c" && key.ctrl) {
        if (copyTuiSelectionToHost()) {
          key.preventDefault();
          key.stopPropagation();
          return;
        }
        const text = inputRef.current?.plainText || "";
        if (text.trim()) {
          inputRef.current?.clear();
          replacePasteBlocks([]);
        } else {
          handleExit();
        }
        return;
      }
      if (typeaheadRef.current.visible) {
        if (key.name === "up") {
          typeaheadRef.current.navigateUp();
          return;
        }
        if (key.name === "down") {
          typeaheadRef.current.navigateDown();
          return;
        }
        if (key.name === "tab" || key.name === "return") {
          key.preventDefault();
          key.stopPropagation();
          typeaheadRef.current.accept();
          return;
        }
        if (isEscapeKey(key)) {
          typeaheadRef.current.dismiss();
          return;
        }
      }
      if (key.name === "tab" && !isProcessing) {
        cycleMode();
        return;
      }
    },
    [
      agentRows,
      agentsEditorField,
      agentsModalIndex,
      beginTelegramFromConnect,
      beginSlackFromConnect,
      activateSlackPanelRow,
      slackStatus,
      slackPanelIndex,
      submitSlackToken,
      btwState,
      closeApiKeyModal,
      connectModalIndex,
      cycleApiKeyProvider,
      cycleMode,
      cycleMcpEditorTransport,
      deleteSavedMcp,
      dismissBtw,
      dismissPlan,
      editingSubagent,
      editSavedMcp,
      adjustModelReasoningEffort,
      filteredModelIds,
      filteredModels,
      selectModel,
      subagentModels,
      applyImagePaste,
      filteredSlashItems,
      handleExit,
      handlePlanSelect,
      handleSlashMenuSelect,
      interruptActiveRun,
      isPlanConfirmTab,
      isProcessing,
      isSinglePlan,
      mcpEditorField,
      mcpEditorFields,
      mcpModalIndex,
      mcpRows,
      modelPickerIndex,
      openCatalogMcp,
      pasteIntoAgentsField,
      pasteIntoMcpField,
      openMcpEditor,
      replacePasteBlocks,
      openSubagentEditor,
      removeSchedule,
      scheduleModalIndex,
      scheduleRows,
      showScheduleDetails,
      activateTelegramPanelRow,
      telegramPanelIndex,
      telegramStatus,
      submitTelegramToken,
      submitMcpEditor,
      submitSubagentEditor,
      planQuestions,
      planTabCount,
      pqs,
      removeEditingSubagent,
      applyRecapsEnabled,
      applySandboxMode,
      applySandboxSettings,
      recapsEnabled,
      sandboxSettings,
      sandboxSettingsEditing,
      sandboxSettingsEditBuffer,
      sandboxSettingsFocusIndex,
      sandboxMode,
      showModelPicker,
      showSkillsModal,
      skillsModalIndex,
      skillsRows,
      skillsSearchQuery,
      showPlanPanel,
      showProjectPicker,
      projectPickerIndex,
      projectPickerRows,
      projectPathQuery,
      switchProject,
      showRecapPicker,
      showBrowserPicker,
      browserPickerIndex,
      applyBrowserMode,
      showThemePicker,
      themePickerIndex,
      applyTheme,
      showSandboxPicker,
      showSlashMenu,
      slashMenuIndex,
      slashSearchQuery,
      submitApiKey,
      submitPlanAnswers,
      applyPromptPaste,
      showFlashNotice,
      copyTuiSelectionToHost,
      toggleSavedMcp,
      transcriptRows,
      findOpen,
      findMatches,
      findIndex,
      turnAnchors,
      jumpToRow,
      messages,
      sidebarOpen,
    ],
  );
  useKeyboard(handleKey);

  const handlePaste = useCallback(
    (event: PasteEvent) => {
      if (isBinaryPaste(event.metadata)) return;
      // Raw image bytes come first: a pasted screenshot must never be decoded
      // as text and dumped into the prompt as mojibake.
      const image = imageFromBytes(event.bytes);
      if (image && applyImagePaste(image)) {
        event.preventDefault();
        return;
      }
      const text = decodePasteBytes(event.bytes);
      if (applyPromptPaste(text)) {
        event.preventDefault();
        return;
      }
      // A short single-line paste belongs in the prompt box. opentui does not
      // insert it for us: it calls `handlePaste`, which no renderable
      // implements, so the text used to be dropped here. Insert it ourselves.
      const inline = sanitizePastedFieldText(text, { singleLine: true });
      if (!inline) return;
      event.preventDefault();
      inputRef.current?.insertText(inline);
    },
    [applyImagePaste, applyPromptPaste],
  );

  /**
   * Pickers that take typed text (project, model) render no textarea, so a
   * bracketed paste has no focused renderable to land on and would be dropped.
   * Global paste listeners run before renderable handlers, so claim the event
   * here while one of those pickers is open.
   */
  useEffect(() => {
    const onPickerPaste = (event: PasteEvent) => {
      if (event.metadata?.kind === "binary") return;
      const text = decodePasteBytes(event.bytes);
      // The token dialog claims a terminal paste (Ctrl+Shift+V) for its own
      // field, so it never falls through to the prompt behind it.
      if (showTelegramTokenModalRef.current) {
        const token = text.trim();
        if (!token) return;
        event.preventDefault();
        telegramTokenInputRef.current?.insertText(token);
        setTelegramTokenError(null);
        return;
      }
      if (showSlackTokenModalRef.current) {
        const token = text.trim();
        if (!token) return;
        event.preventDefault();
        slackTokenInputRef.current?.insertText(token);
        setSlackTokenError(null);
        return;
      }
      if (showProjectPicker) {
        const path = normalizePastedPath(text);
        if (!path) return;
        event.preventDefault();
        setProjectPathQuery((q) => q + path);
        setProjectPickerIndex(0);
        return;
      }
      if (showModelPicker) {
        const query = normalizePastedPath(text);
        if (!query) return;
        event.preventDefault();
        setModelSearchQuery((q) => q + query);
        setModelPickerIndex(0);
      }
    };

    renderer.keyInput.on("paste", onPickerPaste);
    return () => {
      renderer.keyInput.off("paste", onPickerPaste);
    };
  }, [renderer, showProjectPicker, showModelPicker]);

  const handleSubmit = useCallback(() => {
    const raw = inputRef.current?.plainText || "";
    if (!raw.trim() && pasteBlocksRef.current.length === 0) {
      if (!hasApiKeyRef.current) {
        // The intro screen uses an empty enter as its "set up a key" action.
        openApiKeyModal();
        return;
      }
      if (queuedMessagesRef.current.length > 0 && isProcessingRef.current) {
        interruptedRunIdRef.current = activeRunIdRef.current;
        const activeAgent = activeTurnRef.current?.agent ?? agent;
        activeTurnRef.current = null;
        clearLiveTurnUi();
        activeAgent.abort();
      }
      return;
    }
    inputRef.current?.clear();
    let message = raw;
    let display = raw;
    const blocks = [...pasteBlocksRef.current];
    replacePasteBlocks([]);
    for (const block of blocks) {
      const token = getPasteBlockToken(block);
      message = message.replace(token, block.content);
      // Images keep their [Image #N] chip in the transcript; the temp file path
      // is only meaningful to the model, not to the reader.
      if (!block.isImage) display = display.replace(token, block.content);
    }
    const displayText = display.trim();
    const fileBlocks = [...fileMentionBlocksRef.current];
    fileMentionBlocksRef.current = [];
    for (const block of fileBlocks) {
      message = message.replace(getFileMentionToken(block), `@${block.path}`);
    }
    if (!message.trim()) return;
    const tags = parsePromptTags(message);
    // Slash commands run before the key gate so setup (/key, /help, /models)
    // stays usable while no key exists yet.
    if (!tags && handleCommand(message)) return;
    if (!hasApiKeyRef.current) {
      openApiKeyModal();
      return;
    }
    let enhancedMessage = processAtMentions(message.trim(), agent.getCwd()).enhancedMessage;
    if (tags) {
      const tagged = buildTaggedPrompt({
        tags: { ...tags, message: processAtMentions(tags.message, agent.getCwd()).enhancedMessage },
        skills: discoverSkills(agent.getCwd()),
        activeNames: loadActiveSkillNames(),
        mcpIds: loadMcpServers()
          .filter((server) => server.enabled)
          .map((server) => server.id),
      });
      if (!tagged.ok) {
        // Give the text back so the user only has to add what was missing.
        inputRef.current?.insertText(message);
        showFlashNotice(tagged.error);
        return;
      }
      enhancedMessage = tagged.text;
    }
    if (isProcessingRef.current) {
      queuedMessagesRef.current.push({ text: enhancedMessage, displayText });
      setQueuedMessages(queuedMessagesRef.current.map((msg) => msg.displayText));
      setTimeout(scrollToBottom, 10);
      return;
    }
    processMessage(enhancedMessage, displayText);
  }, [
    agent,
    clearLiveTurnUi,
    handleCommand,
    openApiKeyModal,
    processMessage,
    replacePasteBlocks,
    scrollToBottom,
    showFlashNotice,
  ]);

  const hasMessages = messages.length > 0 || streamContent || isProcessing;

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: OpenCode-style copy-on-mouse-up on root surface
    <box
      width={width}
      height={height}
      backgroundColor={t.background}
      flexDirection="column"
      onMouseUp={handleRootMouseUp}
    >
      {copyFlashId > 0 ? <CopyFlashBanner t={t} width={width} notice={flashNotice} /> : null}
      {hasMessages ? (
        <box flexGrow={1} flexDirection="row">
          <box flexGrow={1} flexDirection="column" minWidth={0}>
            <SessionHeader t={t} modeInfo={modeInfo} sessionTitle={sessionTitle} sessionId={sessionId} />
            <box flexGrow={1} paddingBottom={1} paddingTop={1} paddingLeft={2} paddingRight={2} gap={1}>
              {/* Scrollable messages */}
              <scrollbox {...scrollbarStyle(t)} ref={scrollRef} flexGrow={1} stickyScroll={true} stickyStart="bottom">
                <TranscriptRows
                  rows={transcriptRows}
                  t={t}
                  modeColor={modeInfo.color}
                  expandedMessages={expandedMessages}
                  turnEndedAt={turnEndedAt}
                />
                {/* The live turn: everything still in progress, on a rail carrying the conduction pulse. */}
                {(isProcessing || streamContent || streamReasoning || activeToolCalls.length > 0 || activeSubagent) && (
                  <Railed color={t.textDim} glow={t.accent} mode="live">
                    {liveTurnSourceLabel && (activeToolCalls.length > 0 || streamContent || isProcessing) && (
                      <box paddingLeft={3} marginTop={1} flexShrink={0}>
                        <text fg={t.textMuted}>{liveTurnSourceLabel}</text>
                      </box>
                    )}
                    {/* Active tool calls — pending inline */}
                    {activeToolCalls.map((tc) =>
                      tc.function.name === "task" ? (
                        <SubagentTaskLine
                          key={tc.id}
                          t={t}
                          agent={tryParseArg(tc, "agent") || "sub-agent"}
                          label={toolArgs(tc) || "Working"}
                          pending
                        />
                      ) : tc.function.name === "delegate" ? (
                        <DelegationTaskLine
                          key={tc.id}
                          t={t}
                          label={toolArgs(tc) || "Background research"}
                          pending
                          id={undefined}
                        />
                      ) : (
                        <InlineTool key={tc.id} t={t} pending toolName={tc.function.name}>
                          {toolLabel(tc)}
                        </InlineTool>
                      ),
                    )}
                    {activeSubagent && <SubagentActivity t={t} status={activeSubagent} />}
                    {/* Streaming reasoning (thinking) */}
                    {streamReasoning && (
                      <box
                        border={["left"]}
                        customBorderChars={SPLIT}
                        borderColor={t.textDim}
                        paddingLeft={2}
                        marginTop={1}
                        flexShrink={0}
                        flexDirection="column"
                      >
                        <text>
                          <span style={{ fg: t.textDim }}>{"Thinking  "}</span>
                          <span style={{ fg: t.textMuted }}>{reasoningSummary(streamReasoning)}</span>
                          {reasoningLineCount(streamReasoning) > 1 ? (
                            <span style={{ fg: t.textDim }}>{`  ${reasoningLineCount(streamReasoning)} lines`}</span>
                          ) : null}
                        </text>
                      </box>
                    )}
                    {/* Streaming assistant content */}
                    {streamContent && (
                      <box paddingLeft={3} marginTop={1} flexShrink={0}>
                        <StreamingMarkdown content={streamContent} t={t} />
                      </box>
                    )}
                    {/* A tool call still being written: show it moving instead of a frozen screen */}
                    {isProcessing && preparingTool && (
                      <PreparingToolLine t={t} name={preparingTool.name} chars={preparingTool.chars} />
                    )}
                    {/* Text is showing but the model has gone quiet: say so, with how long */}
                    {isProcessing &&
                      (streamContent || streamReasoning) &&
                      !preparingTool &&
                      activeToolCalls.length === 0 && <WaitingLine t={t} lastActivityRef={lastStreamActivityRef} />}
                    {/* Waiting indicator */}
                    {isProcessing && !streamContent && !streamReasoning && activeToolCalls.length === 0 && (
                      <BusyIndicator t={t} startedAt={startTimeRef.current || Date.now()} />
                    )}
                  </Railed>
                )}
                {/* Plan questions panel — inline, OpenCode-style */}
                {showPlanPanel && <PlanQuestionsPanel t={t} questions={planQuestions} state={pqs} />}
              </scrollbox>
              {btwState && <BtwOverlay state={btwState} theme={t} />}
              {findOpen && (
                <box paddingLeft={2} paddingRight={2} paddingTop={1} flexShrink={0} backgroundColor={t.backgroundPanel}>
                  <text>
                    <span style={{ fg: t.primary }}>{"find: "}</span>
                    <span style={{ fg: t.text }}>{findQuery || "type to search"}</span>
                    <span style={{ fg: t.textDim }}>
                      {`   ${findMatches.length > 0 ? `${findIndex + 1}/${findMatches.length}` : "no matches"}`}
                    </span>
                    <span style={{ fg: t.textMuted }}>{"   esc close"}</span>
                  </text>
                </box>
              )}
              {/* Prompt */}
              <box flexShrink={0} flexDirection="column">
                {todos.length > 0 && hasUnfinishedTodos(todos) ? <TodoPanel t={t} todos={todos} /> : null}
                {sessionRecap ? <RecapBanner t={t} recap={sessionRecap} /> : null}
                {updateNotice ? <UpdateBanner t={t} notice={updateNotice} /> : null}
                <PromptBox
                  t={t}
                  inputRef={inputRef}
                  isProcessing={isProcessing}
                  showModelPicker={showModelPicker}
                  showSkillsModal={showSkillsModal}
                  showSandboxPicker={showSandboxPicker}
                  showSlashMenu={showSlashMenu}
                  showPlanQuestions={showPlanPanel}
                  showApiKeyModal={showApiKeyModal}
                  blockPrompt={blockPrompt}
                  onSubmit={handleSubmit}
                  onPaste={handlePaste}
                  pasteBlocks={pasteBlocks}
                  modeInfo={modeInfo}
                  model={model}
                  modelInfo={modelInfo}
                  contextStats={contextStats}
                  queuedCount={queuedMessages.length}
                  queuedMessages={queuedMessages}
                  typeahead={typeahead}
                  keyBindings={TEXTAREA_KEYBINDINGS}
                />
              </box>
            </box>
            <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="row" flexShrink={0}>
              <text fg={t.textDim}>{agent.getCwd().replace(os.homedir(), "~")}</text>
              {sandboxMode === "shuru" ? <text fg={t.warning}>{" · sandbox"}</text> : null}
              <box flexGrow={1} />
            </box>
          </box>
          {sidebarOpen ? <SessionInfoPanel t={t} model={sessionInfo} /> : null}
        </box>
      ) : (
        /* ── Home ───────────────────────────────────────── */
        <>
          <box flexGrow={1} alignItems="center" paddingLeft={2} paddingRight={2}>
            <box flexGrow={1} minHeight={0} />
            <box flexShrink={0} alignItems="center">
              <HomeLockup t={t} />
            </box>
            {!hasApiKey && (
              <box flexShrink={0} alignItems="center" flexDirection="column" marginTop={1} gap={1}>
                <text fg={t.textDim}>{INTRO_SETUP_HINT}</text>
                <box flexDirection="row" gap={2}>
                  {INTRO_SHORTCUTS.map((shortcut) => (
                    <text key={shortcut.command}>
                      <span style={{ fg: t.primary }}>{`${shortcut.command} `}</span>
                      <span style={{ fg: t.textMuted }}>{shortcut.label}</span>
                    </text>
                  ))}
                </box>
              </box>
            )}
            <box height={1} minHeight={0} flexShrink={1} />
            <box width="100%" maxWidth={75} flexShrink={0}>
              <PromptBox
                t={t}
                inputRef={inputRef}
                isProcessing={isProcessing}
                showModelPicker={showModelPicker}
                showSkillsModal={showSkillsModal}
                showSandboxPicker={showSandboxPicker}
                showSlashMenu={showSlashMenu}
                showPlanQuestions={showPlanPanel}
                showApiKeyModal={showApiKeyModal}
                blockPrompt={blockPrompt}
                onSubmit={handleSubmit}
                onPaste={handlePaste}
                pasteBlocks={pasteBlocks}
                modeInfo={modeInfo}
                model={model}
                modelInfo={modelInfo}
                contextStats={contextStats}
                placeholder={"What are we building?"}
                typeahead={typeahead}
                keyBindings={TEXTAREA_KEYBINDINGS}
              />
            </box>
            <box height={2} minHeight={0} flexShrink={1} />
            <box flexGrow={1} minHeight={0} />
          </box>
          <box paddingLeft={2} paddingRight={2} paddingBottom={1} flexDirection="row" flexShrink={0}>
            <text fg={t.textDim}>
              {shortenPathStart(agent.getCwd().replace(os.homedir(), "~"), width - footerRightWidth - 8)}
            </text>
            {sandboxMode === "shuru" ? <text fg={t.warning}>{" · sandbox"}</text> : null}
            <box flexGrow={1} />
            {updateNotice ? (
              <text>
                <span style={{ fg: t.planOptionCheck }}>{`${updateNotice.latest} available · `}</span>
                <span style={{ fg: t.text }}>{updateNotice.command}</span>
                <span style={{ fg: t.textDim }}>{`  v${startupConfig.version}`}</span>
              </text>
            ) : (
              <text fg={t.textDim}>{`v${startupConfig.version}`}</text>
            )}
          </box>
        </>
      )}
      {showApiKeyModal && (
        <ApiKeyModal
          t={t}
          width={width}
          height={height}
          inputRef={apiKeyInputRef}
          error={apiKeyError}
          row={apiKeyRows[apiKeyIndex]}
          position={apiKeyIndex + 1}
          total={apiKeyRows.length}
          onSubmit={submitApiKey}
        />
      )}
      {showSlashMenu && (
        <SlashMenuModal
          t={t}
          selectedIndex={slashMenuIndex}
          width={width}
          height={height}
          searchQuery={slashSearchQuery}
          filteredItems={filteredSlashItems}
        />
      )}
      {showMcpModal && !showMcpEditor && (
        <McpBrowserModal
          t={t}
          width={width}
          height={height}
          selectedIndex={mcpModalIndex}
          searchQuery={mcpSearchQuery}
          rows={mcpRows}
        />
      )}
      {showMcpEditor && (
        <McpEditorModal
          t={t}
          width={width}
          height={height}
          draft={mcpEditorDraft}
          focusedField={mcpEditorField}
          syncKey={mcpEditorSyncKey}
          error={mcpEditorError}
          title={editingMcpId ? "Edit MCP Server" : "Add MCP Server"}
          labelRef={mcpLabelRef}
          urlRef={mcpUrlRef}
          headersRef={mcpHeadersRef}
          commandRef={mcpCommandRef}
          argsRef={mcpArgsRef}
          cwdRef={mcpCwdRef}
          envRef={mcpEnvRef}
          onSubmit={submitMcpEditor}
        />
      )}
      {showScheduleModal && (
        <ScheduleBrowserModal
          t={t}
          width={width}
          height={height}
          selectedIndex={scheduleModalIndex}
          searchQuery={scheduleSearchQuery}
          rows={scheduleRows}
        />
      )}
      {showAgentsModal && !showAgentsEditor && (
        <SubagentsBrowserModal
          t={t}
          width={width}
          height={height}
          selectedIndex={agentsModalIndex}
          searchQuery={agentsSearchQuery}
          rows={agentRows}
        />
      )}
      {showAgentsEditor && (
        <SubagentEditorModal
          key={`subagent-editor-${agentsEditorSyncKey}`}
          t={t}
          width={width}
          height={height}
          draft={agentsEditorDraft}
          focusedField={agentsEditorField}
          modelIndex={agentsEditorModelIndex}
          models={subagentModels}
          error={agentsEditorError}
          title={editingSubagent ? `Edit sub-agent: ${formatSubagentName(editingSubagent.name)}` : "Add sub-agent"}
          nameRef={subagentNameRef}
          instructionRef={subagentInstructionRef}
          onSubmit={submitSubagentEditor}
          showRemoveHint={!!editingSubagent}
        />
      )}
      {showSkillsModal && (
        <SkillsModal
          t={t}
          width={width}
          height={height}
          rows={skillsRows}
          selectedIndex={skillsModalIndex}
          searchQuery={skillsSearchQuery}
          activeCount={activeSkills.length}
          preview={skillsPreview}
          notice={skillsNotice}
        />
      )}
      {showModelPicker && (
        <ModelPickerModal
          t={t}
          currentModel={model}
          selectedIndex={modelPickerIndex}
          width={width}
          height={height}
          searchQuery={modelSearchQuery}
          entries={filteredModels}
          reasoningEffortByModel={reasoningEffortByModel}
        />
      )}
      {showRecapPicker && <RecapPickerModal t={t} enabled={recapsEnabled} width={width} height={height} />}
      {showBrowserPicker && (
        <BrowserPickerModal t={t} mode={browserModeState} index={browserPickerIndex} width={width} height={height} />
      )}
      {showThemePicker && (
        <ThemePickerModal t={t} selectedIndex={themePickerIndex} currentId={themeId} width={width} height={height} />
      )}
      {showProjectPicker && (
        <ProjectPickerModal
          t={t}
          rows={projectPickerRows}
          query={projectPathQuery}
          selectedIndex={projectPickerIndex}
          currentPath={agent.getCwd()}
          width={width}
          height={height}
        />
      )}
      {showSandboxPicker && (
        <SandboxPickerModal
          t={t}
          currentMode={sandboxMode}
          settings={sandboxSettings}
          focusIndex={sandboxSettingsFocusIndex}
          editing={sandboxSettingsEditing}
          editBuffer={sandboxSettingsEditBuffer}
          width={width}
          height={height}
        />
      )}
      {showConnectModal && (
        <ConnectModal
          t={t}
          width={width}
          height={height}
          selectedIndex={connectModalIndex}
          channels={CONNECT_CHANNELS}
        />
      )}
      {showTelegramTokenModal && (
        <TelegramTokenModal
          t={t}
          width={width}
          height={height}
          inputRef={telegramTokenInputRef}
          error={telegramTokenError}
          onSubmit={submitTelegramToken}
        />
      )}
      {showTelegramPanel && (
        <TelegramPanel
          t={t}
          width={width}
          height={height}
          status={telegramStatus}
          index={telegramPanelIndex}
          note={telegramPanelNote}
        />
      )}
      {showSlackTokenModal && (
        <SlackTokenModal
          t={t}
          width={width}
          height={height}
          field={showSlackTokenModal}
          inputRef={slackTokenInputRef}
          error={slackTokenError}
          onSubmit={submitSlackToken}
        />
      )}
      {showSlackPanel && (
        <SlackPanel
          t={t}
          width={width}
          height={height}
          status={slackStatus}
          index={slackPanelIndex}
          note={slackPanelNote}
        />
      )}
    </box>
  );
}

/* ── Session Header ──────────────────────────────────────────── */

function SessionHeader({
  t,
  modeInfo,
  sessionTitle,
  sessionId,
}: {
  t: Theme;
  modeInfo: (typeof MODES)[number];
  sessionTitle: string | null;
  sessionId: string | null;
}) {
  return (
    <box flexShrink={0} width="100%">
      <box flexDirection="row" width="100%" paddingTop={1} paddingBottom={1} paddingLeft={2} paddingRight={2}>
        <text>
          <span style={{ fg: modeInfo.color }}>
            <b>{modeInfo.label}</b>
          </span>
          {sessionTitle ? (
            <span style={{ fg: t.text }}>
              <b>
                {": "}
                {sessionTitle}
              </b>
            </span>
          ) : null}
        </text>
        <box flexGrow={1} />
        {sessionId ? <text fg={t.textDim}>{sessionId}</text> : null}
      </box>
    </box>
  );
}

function RecapBanner({ t, recap }: { t: Theme; recap: string }) {
  return (
    <box width="100%" paddingBottom={1}>
      <text>
        <span style={{ fg: t.textDim }}>{"※ recap: "}</span>
        <span style={{ fg: t.textMuted }}>{recap}</span>
      </text>
    </box>
  );
}

function UpdateBanner({ t, notice }: { t: Theme; notice: UpdateNotice }) {
  return (
    <box width="100%" paddingBottom={1}>
      <text>
        <span style={{ fg: t.planOptionCheck }}>{`↑ Cortex CLI ${notice.latest} is available · `}</span>
        <span style={{ fg: t.textMuted }}>{"run "}</span>
        <span style={{ fg: t.text }}>{notice.command}</span>
      </text>
      {notice.url ? (
        <text>
          <span style={{ fg: t.textDim }}>{`  or copy the install command at ${notice.url}`}</span>
        </text>
      ) : null}
    </box>
  );
}

/* ── Prompt Box ──────────────────────────────────────────────── */

const CLIPBOARD_READ_HINT =
  process.platform === "linux"
    ? "Can't read clipboard: use Ctrl+Shift+V, or install wl-clipboard."
    : "Can't read clipboard: use your terminal's paste shortcut.";

const TEXTAREA_KEYBINDINGS: KeyBinding[] = [
  { name: "return", action: "submit" },
  { name: "return", shift: true, action: "newline" },
];

function CopyFlashBanner({ t, width, notice }: { t: Theme; width: number; notice?: string | null }) {
  return (
    <box
      position="absolute"
      left={0}
      top={1}
      width={width}
      zIndex={500}
      alignItems="center"
      flexShrink={0}
      backgroundColor={t.background}
      shouldFill={false}
    >
      <box
        height={3}
        paddingLeft={2}
        paddingRight={2}
        backgroundColor={t.queueBg}
        justifyContent="center"
        alignItems="center"
      >
        <text>
          <span style={{ fg: notice ? t.diffRemovedFg : t.accent }}>{notice ? "! " : "✓ "}</span>
          <span style={{ fg: t.text }}>{notice ?? "Copied to clipboard"}</span>
        </text>
      </box>
    </box>
  );
}

function ApiKeyModal({
  t,
  width,
  height,
  inputRef,
  error,
  row,
  position,
  total,
  onSubmit,
}: {
  t: Theme;
  width: number;
  height: number;
  inputRef: React.RefObject<TextareaRenderable | null>;
  error: string | null;
  row: KeyProviderRow | undefined;
  position: number;
  total: number;
  onSubmit: () => void;
}) {
  const overlayBg = scrimColor(t);
  const panelWidth = Math.min(72, width - 6);
  const panelHeight = 16;
  const top = bottomAlignedModalTop(height, panelHeight);
  const name = row?.name ?? "provider";
  const fallbackHint = row ? API_KEY_PLACEHOLDERS[row.provider] : "";
  const placeholder = row?.keyHint ? `${row.keyHint}...` : fallbackHint;
  const canCycle = total > 1;

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Add API key"}</b>
          </text>
          <text fg={t.textMuted}>{canCycle ? `${position}/${total}  esc` : "esc"}</text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.text}>{`Paste your ${name} key to unlock chat.`}</text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1} flexDirection="row" alignItems="center" gap={1}>
          <text fg={t.textMuted}>{canCycle ? "◀" : " "}</text>
          <text fg={t.primary}>
            <b>{name}</b>
          </text>
          {row?.description ? <text fg={t.textMuted}>{`· ${row.description}`}</text> : null}
          <box flexGrow={1} />
          <text fg={t.textMuted}>{canCycle ? "▶" : " "}</text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <box backgroundColor={t.backgroundElement} paddingLeft={1} paddingRight={1} width="100%">
            <textarea
              ref={inputRef}
              onPaste={pasteHandlerFor(inputRef, true)}
              focused={true}
              placeholder={placeholder}
              textColor={t.text}
              backgroundColor={t.backgroundElement}
              placeholderColor={t.textMuted}
              minHeight={1}
              maxHeight={3}
              wrapMode="word"
              keyBindings={TEXTAREA_KEYBINDINGS}
              onSubmit={onSubmit as unknown as () => void}
            />
          </box>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1} flexDirection="column">
          {row?.signupUrl ? (
            <text>
              <span style={{ fg: t.textMuted }}>{"Get a key: "}</span>
              <span style={{ fg: t.text }}>{row.signupUrl}</span>
            </text>
          ) : null}
          {row?.envName ? <text fg={t.textDim}>{`Or set ${row.envName} in your environment.`}</text> : null}
        </box>
        <box flexGrow={1} minHeight={0} />
        <box paddingLeft={2} paddingRight={2} paddingBottom={1}>
          {error ? (
            <text fg={t.diffRemovedFg}>{error}</text>
          ) : (
            <text>
              {canCycle ? (
                <>
                  <span style={{ fg: t.primary }}>{"↑↓ "}</span>
                  <span style={{ fg: t.textMuted }}>{"provider  ·  "}</span>
                </>
              ) : null}
              <span style={{ fg: t.primary }}>{"enter "}</span>
              <span style={{ fg: t.textMuted }}>{"save  ·  "}</span>
              <span style={{ fg: t.primary }}>{"esc "}</span>
              <span style={{ fg: t.textMuted }}>{"hide"}</span>
            </text>
          )}
        </box>
      </box>
    </box>
  );
}

/* ── Messages ────────────────────────────────────────────────── */

const USER_MSG_COLLAPSED_LINES = 5;

function UserMessageContent({ content, t, expanded }: { content: string; t: Theme; expanded: boolean }) {
  const lines = content.split("\n");
  const isLong = lines.length > USER_MSG_COLLAPSED_LINES;

  if (!isLong) {
    return <text fg={t.text}>{content}</text>;
  }

  if (expanded) {
    return (
      <>
        <text fg={t.text}>{content}</text>
        <box marginTop={1}>
          <text fg={t.textDim}>
            {"ctrl+e "}
            <span style={{ fg: t.textMuted }}>{"collapse"}</span>
          </text>
        </box>
      </>
    );
  }

  const preview = lines.slice(0, USER_MSG_COLLAPSED_LINES).join("\n");
  const hiddenCount = lines.length - USER_MSG_COLLAPSED_LINES;
  return (
    <>
      <text fg={t.text}>{preview}</text>
      <box marginTop={1}>
        <text fg={t.textDim}>
          {"ctrl+e "}
          <span style={{ fg: t.textMuted }}>{`expand (${hiddenCount} more lines)`}</span>
        </text>
      </box>
    </>
  );
}

/**
 * One past message. Memoised: the live reply updates up to 30 times a second,
 * and without memo every earlier message (with its Markdown) re-rendered each
 * time, so a long chat cost several times more CPU per token than a new one.
 */
/**
 * One row of the transcript. The gap above it comes from `rowGap`, which
 * keeps a run of tool calls tight and separates everything else, so the
 * rhythm is decided in one place and views below never set their own
 * marginTop.
 */
const TranscriptRow = memo(function TranscriptRow({
  gap,
  t,
  rail = "none",
  settle = false,
  children,
}: {
  gap: number;
  t?: Theme;
  /** The agent's rail beside this row (rows.ts railRoles). */
  rail?: RailRole;
  /** Play the rail's completion pulse (a footer whose turn just ended). */
  settle?: boolean;
  children: React.ReactNode;
}) {
  if (rail === "none" || !t) {
    return (
      <box marginTop={gap} flexShrink={0} flexDirection="column">
        {children}
      </box>
    );
  }
  // The gap goes inside the rail so the rails of consecutive rows join into one line.
  return (
    <Railed color={t.textDim} glow={t.accent} paddingTop={gap} cap={rail === "end"} mode={settle ? "settle" : "still"}>
      {children}
    </Railed>
  );
});

/** The last footer pulses when a turn finished this recently; reopening a session finishes no turn, so plays nothing. */
const SETTLE_WINDOW_MS = 2500;

const TranscriptRows = memo(function TranscriptRows({
  rows,
  t,
  modeColor,
  expandedMessages,
  turnEndedAt = 0,
}: {
  rows: TranscriptRowModel[];
  t: Theme;
  modeColor: string;
  expandedMessages: Set<number>;
  /** When the last turn finished (epoch ms), 0 if none in this run. */
  turnEndedAt?: number;
}) {
  const rails = railRoles(rows);
  let lastFooter = -1;
  rows.forEach((row, i) => {
    if (row.kind === "turn-footer") lastFooter = i;
  });
  const settling = turnEndedAt > 0 && Date.now() - turnEndedAt < SETTLE_WINDOW_MS;
  return rows.map((row, rowIdx) => {
    const gap = rowGap(rowIdx > 0 ? rows[rowIdx - 1]! : null, row);
    const rail = rails[rowIdx] ?? "none";
    return row.kind === "turn-footer" ? (
      <TranscriptRow
        key={`footer-${row.endIndex}`}
        gap={gap}
        t={t}
        rail={rail}
        settle={settling && rowIdx === lastFooter}
      >
        <box paddingLeft={3}>
          <text fg={t.textDim}>{formatTurnStats(row.stats)}</text>
        </box>
      </TranscriptRow>
    ) : row.kind === "group" ? (
      <TranscriptRow key={`group-${row.startIndex}-${row.entries.length}`} gap={gap} t={t} rail={rail}>
        <ToolGroupView t={t} modeColor={modeColor} group={row} expanded={expandedMessages.has(row.startIndex)} />
      </TranscriptRow>
    ) : (
      <TranscriptRow
        key={`${row.entry.timestamp.getTime()}-${row.entry.type}-${row.entry.remoteKey ?? ""}-${row.entry.content.slice(0, 24)}`}
        gap={gap}
        t={t}
        rail={rail}
      >
        <MessageView entry={row.entry} t={t} modeColor={modeColor} expanded={expandedMessages.has(row.index)} />
      </TranscriptRow>
    );
  });
});

const MessageView = memo(function MessageView({
  entry,
  t,
  modeColor,
  expanded,
}: {
  entry: ChatEntry;
  t: Theme;
  modeColor: string;
  expanded: boolean;
}) {
  switch (entry.type) {
    case "user":
      return (
        <box border={["left"]} customBorderChars={SPLIT} borderColor={entry.modeColor || modeColor} marginBottom={1}>
          <box
            paddingTop={1}
            paddingBottom={1}
            paddingLeft={2}
            backgroundColor={t.backgroundPanel}
            flexShrink={0}
            flexDirection="column"
          >
            {entry.sourceLabel ? <text fg={t.textMuted}>{entry.sourceLabel}</text> : null}
            <UserMessageContent content={entry.content} t={t} expanded={expanded} />
          </box>
        </box>
      );

    case "assistant":
      return (
        <box paddingLeft={3} flexShrink={0} flexDirection="column">
          {entry.sourceLabel ? <text fg={t.textMuted}>{entry.sourceLabel}</text> : null}
          <Markdown content={entry.content} t={t} />
        </box>
      );

    case "tool_call":
      return (
        <box paddingLeft={3}>
          <text>
            <span style={{ fg: entry.modeColor || modeColor }}>{"▣ "}</span>
            <span style={{ fg: t.textMuted }}>{entry.content.replace("▣  ", "")}</span>
          </text>
        </box>
      );

    case "tool_result": {
      const name = entry.toolCall?.function.name || "tool";
      const args = toolArgs(entry.toolCall);
      const diff = entry.toolResult?.diff;
      const plan = entry.toolResult?.plan;

      if (name === "generate_plan" && plan) {
        return <PlanView plan={plan} t={t} />;
      }

      if (name === "ask_user" && entry.toolResult?.success) {
        return <AskAnswersView t={t} toolCall={entry.toolCall} output={entry.content} />;
      }

      if (name === "todo_write" && entry.toolResult?.success) {
        const written = todosFromToolArgs(entry.toolCall?.function.arguments ?? "") ?? [];
        // Once every item is done the line is noise in history: the next
        // prompt should not repeat "Tasks 9/9".
        if (written.length === 0 || !hasUnfinishedTodos(written)) return null;
        return <TodoUpdateLine t={t} todos={written} />;
      }

      if (name === "task" && entry.toolResult?.task) {
        return <TaskResultView t={t} entry={entry} />;
      }

      if (name === "delegate" && entry.toolResult?.delegation) {
        return <DelegationResultView t={t} entry={entry} />;
      }

      if (name === "delegation_list") {
        return <DelegationListView t={t} content={entry.content} />;
      }

      if (name === "delegation_read") {
        return <ToolTextOutputView t={t} label={toolLabel(entry.toolCall!)} content={entry.content} />;
      }

      if (name === "lsp") {
        const lspOp = tryParseArg(entry.toolCall, "operation") || "query";
        const lspFile = tryParseArg(entry.toolCall, "filePath") || "";
        const lspLine = tryParseArg(entry.toolCall, "line");
        const lspPos = lspLine ? `:${lspLine}` : "";
        return (
          <box gap={0}>
            <InlineTool t={t} pending={false} toolName={name} glyph={toolGlyph(name)}>
              {`lsp ${lspOp} ${lspFile}${lspPos}`}
            </InlineTool>
            <LspResultView t={t} operation={lspOp} filePath={lspFile} position={lspPos} content={entry.content} />
          </box>
        );
      }

      if ((entry.toolResult?.media?.length ?? 0) > 0) {
        if (name === "generate_image" || name === "generate_video") {
          return <MediaAutoOpenView t={t} label={toolLabel(entry.toolCall!)} toolResult={entry.toolResult!} />;
        }
        return <MediaToolResultView t={t} label={toolLabel(entry.toolCall!)} toolResult={entry.toolResult!} />;
      }

      if (name === "write_file" || name === "edit_file") {
        const filePath = diff?.filePath || tryParseArg(entry.toolCall, "path") || args;
        const label = name === "write_file" ? `Write ${filePath}` : `Edit ${filePath}`;
        const failed = entry.toolResult?.success === false;
        // A new file already lists every line in the diff, so a code preview
        // only appears when there is no diff to show.
        const written = !diff && name === "write_file" ? tryParseArg(entry.toolCall, "content") : "";
        return (
          <box gap={0}>
            <InlineTool
              t={t}
              pending={false}
              toolName={name}
              glyph={toolGlyph(name)}
              failed={failed}
              error={failed ? entry.toolResult?.error : undefined}
            >
              {label}
            </InlineTool>
            {diff && <DiffView t={t} diff={diff} expanded={expanded} />}
            {written ? (
              <box paddingLeft={5} marginTop={1} flexShrink={0}>
                <CodeBlock t={t} content={written} filePath={filePath} expanded={expanded} />
              </box>
            ) : null}
            {(entry.toolResult?.lspDiagnostics?.length ?? 0) > 0 && (
              <LspDiagnosticsView t={t} diagnostics={entry.toolResult?.lspDiagnostics ?? []} />
            )}
          </box>
        );
      }

      if (name === "bash" && entry.toolResult?.backgroundProcess) {
        const bp = entry.toolResult.backgroundProcess;
        return <BackgroundProcessLine t={t} id={bp.id} pid={bp.pid} command={bp.command} />;
      }

      if (name === "bash") {
        const failed = entry.toolResult?.success === false;
        return (
          <ToolOutputView
            t={t}
            label={args}
            content={entry.content}
            failed={failed}
            error={failed ? entry.toolResult?.error : undefined}
            expanded={expanded}
          />
        );
      }

      if (name === "process_logs") {
        return <ProcessLogsView t={t} content={entry.content} />;
      }

      if (name === "process_stop" || name === "process_list") {
        return (
          <InlineTool t={t} pending={false}>
            {entry.content}
          </InlineTool>
        );
      }

      if (name === "read_file") {
        const readPath = tryParseArg(entry.toolCall, "path") || args;
        const readLines = bodyLineCount(entry.content);
        return (
          <InlineTool t={t} pending={false} toolName={name} glyph={toolGlyph(name)}>
            {`Read ${readPath}${readLines > 0 ? ` · ${readLines} lines` : ""}`}
          </InlineTool>
        );
      }
      if (name === "search_web" || name === "search_x")
        return (
          <InlineTool t={t} pending={false} toolName={name} glyph={toolGlyph(name)}>
            {name === "search_web" ? "Web" : "X"}
            {` Search "${args}"`}
          </InlineTool>
        );

      const genericCount = toolResultCount(name, entry.content);
      return (
        <InlineTool
          t={t}
          pending={false}
          toolName={name}
          glyph={toolGlyph(name)}
          failed={entry.toolResult?.success === false}
        >
          {withCount(name === "bash" ? args : `${name} ${args}`, genericCount)}
        </InlineTool>
      );
    }

    default:
      return <text fg={t.textMuted}>{entry.content}</text>;
  }
});

/** The waiting row's look: the thinking spinner, then the label with a light band (Signal) sweeping across it. */
function BusyLine({ t, text }: { t: Theme; text: string }) {
  return (
    <box paddingLeft={3} flexDirection="row" flexShrink={0}>
      <text>
        <CortexSpinner {...THINKING_SPINNER} background={t.background} />{" "}
      </text>
      <ShimmerText content={text} fg={t.textMuted} shimmer={t.subagentAccent} />
    </box>
  );
}

/** "1.2 KB" for a tool call's arguments so far (characters, close enough to bytes for a progress hint). */
function formatInputSize(chars: number): string {
  return chars < 1024 ? `${chars} B` : `${(chars / 1024).toFixed(1)} KB`;
}

/** A tool call the model is still writing, e.g. "Writing write_file call · 3.2 KB". */
function PreparingToolLine({ t, name, chars }: { t: Theme; name: string; chars: number }) {
  return (
    <box paddingLeft={3} flexDirection="row" flexShrink={0} marginTop={1}>
      <text>
        <CortexSpinner {...spinnerForTool(name)} background={t.background} />{" "}
      </text>
      <ShimmerText
        content={`Writing ${name} call · ${formatInputSize(chars)}`}
        fg={t.textMuted}
        shimmer={t.subagentAccent}
      />
    </box>
  );
}

/** Silence after this long, with text already on screen, gets a "Waiting for the model" line. */
const WAITING_AFTER_MS = 8_000;

/**
 * Shown when the reply has started but nothing has arrived for a while, so a
 * slow or stalled model reads as waiting, with a clock, instead of a frozen
 * screen. Polls once a second; renders nothing until the silence is long enough.
 */
function WaitingLine({ t, lastActivityRef }: { t: Theme; lastActivityRef: React.MutableRefObject<number> }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);
  const silentMs = now - lastActivityRef.current;
  if (lastActivityRef.current === 0 || silentMs < WAITING_AFTER_MS) return null;
  return (
    <box marginTop={1} flexShrink={0}>
      <BusyLine t={t} text={`Waiting for the model · ${Math.floor(silentMs / 1000)}s`} />
    </box>
  );
}

/**
 * The waiting row: a task verb plus a live elapsed counter, so a slow model
 * read as "Thinking · 12s" instead of a static label with no sense of time.
 * The 1s ticker lives here, so only this row re-renders each second.
 */
function BusyIndicator({ t, startedAt }: { t: Theme; startedAt: number }) {
  const [elapsed, setElapsed] = useState(0);
  useEffect(() => {
    const tick = () => setElapsed(Math.max(0, Math.floor((Date.now() - startedAt) / 1000)));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [startedAt]);
  const label = elapsed > 0 ? `Thinking · ${elapsed}s` : "Thinking";
  return <BusyLine t={t} text={label} />;
}

/**
 * One tool row. The icon column is always two cells: a spinner while the tool
 * runs, `✕` on failure, otherwise the tool's own glyph. A fixed column means a
 * transcript of twenty calls has one left edge instead of a ragged one, and a
 * row does not shift when it finishes.
 */
function InlineTool({
  t,
  pending,
  toolName,
  glyph,
  failed,
  error,
  children,
}: {
  t: Theme;
  pending: boolean;
  toolName?: string;
  glyph?: string;
  failed?: boolean;
  error?: string;
  children: React.ReactNode;
}) {
  const icon = failed ? "✕" : (glyph ?? (toolName ? toolGlyph(toolName) : "→"));
  const railColor = failed ? t.diffRemovedFg : toolRailColor(t, toolName);
  return (
    <box paddingLeft={3} flexDirection="column">
      <text fg={t.textMuted}>
        {pending && toolName ? (
          <>
            <CortexSpinner {...spinnerForTool(toolName)} background={t.background} />{" "}
          </>
        ) : (
          <span style={{ fg: railColor }}>{`${icon} `}</span>
        )}
        {children}
      </text>
      {failed && error ? (
        <box paddingLeft={2}>
          <text fg={t.diffRemovedFg}>{cleanToolOutput(error)}</text>
        </box>
      ) : null}
    </box>
  );
}

function SubagentTaskLine({ t, agent, label, pending }: { t: Theme; agent: string; label: string; pending: boolean }) {
  const displayLabel = compactTaskLabel(label);
  const displayAgent = formatSubagentName(agent);

  return (
    <box paddingLeft={3}>
      <text>
        {pending ? <CortexSpinner {...spinnerForTool("task")} background={t.background} /> : null}
        {pending ? " " : ""}
        <span style={{ fg: t.subagentAccent }}>
          <b>{`${displayAgent}: ${displayLabel}`}</b>
        </span>
      </text>
    </box>
  );
}

function DelegationTaskLine({ t, label, pending, id }: { t: Theme; label: string; pending: boolean; id?: string }) {
  const displayLabel = compactTaskLabel(label);

  return (
    <box paddingLeft={3}>
      <text>
        {pending ? (
          <CortexSpinner {...spinnerForTool("delegate")} background={t.background} />
        ) : (
          <span style={{ fg: t.subagentAccent }}>{"◆"}</span>
        )}{" "}
        <span style={{ fg: t.subagentAccent }}>
          <b>{"Background"}</b>
        </span>
        <span style={{ fg: t.textMuted }}>
          {" — "}
          {displayLabel}
        </span>
        {id ? <span style={{ fg: t.textDim }}>{`  (${id})`}</span> : null}
      </text>
    </box>
  );
}

function SubagentActivity({ t, status }: { t: Theme; status: SubagentStatus }) {
  return (
    <box paddingLeft={5}>
      <text fg={t.textMuted}>
        {"→ "}
        {truncateLine(status.detail, 100)}
      </text>
    </box>
  );
}

function TaskResultView({ t, entry }: { t: Theme; entry: ChatEntry }) {
  const task = entry.toolResult?.task;
  if (!task) return null;

  return (
    <box gap={0}>
      <SubagentTaskLine t={t} agent={task.agent} label={task.description} pending={false} />
      <box paddingLeft={5}>
        <text fg={t.text}>
          {formatSubagentName(task.agent)}
          {": "}
          {truncateLine(task.summary, 90)}
        </text>
      </box>
    </box>
  );
}

function DelegationResultView({ t, entry }: { t: Theme; entry: ChatEntry }) {
  const delegation = entry.toolResult?.delegation;
  if (!delegation) return null;

  return <DelegationTaskLine t={t} label={delegation.description} pending={false} id={delegation.id} />;
}

function DelegationListView({ t, content }: { t: Theme; content: string }) {
  const items = parseDelegationList(content);

  if (items.length === 0) {
    return (
      <InlineTool t={t} pending={false}>
        {"No background delegations"}
      </InlineTool>
    );
  }

  return (
    <box paddingLeft={3} gap={0}>
      {items.map((item) => {
        const statusColor =
          item.status === "complete"
            ? t.diffAddedFg
            : item.status === "running"
              ? t.subagentAccent
              : item.status === "error"
                ? t.diffRemovedFg
                : t.textMuted;

        return (
          <box key={item.id}>
            <text>
              <span style={{ fg: statusColor }}>{"◆ "}</span>
              <span style={{ fg: t.text }}>{item.id}</span>
              <span style={{ fg: statusColor }}>{` ${item.status}`}</span>
              <span style={{ fg: t.textMuted }}>
                {" — "}
                {truncateLine(item.label, 60)}
              </span>
            </text>
          </box>
        );
      })}
    </box>
  );
}

function parseDelegationList(content: string): { id: string; status: string; label: string }[] {
  const items: { id: string; status: string; label: string }[] = [];
  for (const line of content.split("\n")) {
    const match = line.match(/`([^`]+)`\s+\[(\w+)]\s+(.*)/);
    if (match) {
      items.push({ id: match[1], status: match[2], label: match[3].trim() });
    }
  }
  return items;
}

function BackgroundProcessLine({ t, id, pid, command }: { t: Theme; id: number; pid: number; command: string }) {
  return (
    <box paddingLeft={3}>
      <text>
        <span style={{ fg: t.subagentAccent }}>{"◆ "}</span>
        <span style={{ fg: t.subagentAccent }}>
          <b>{"Background process"}</b>
        </span>
        <span style={{ fg: t.textMuted }}>{` id:${id} pid:${pid}`}</span>
        <span style={{ fg: t.textDim }}>
          {" — "}
          {truncateLine(command, 60)}
        </span>
      </text>
    </box>
  );
}

function formatScheduleDetails(schedule: StoredSchedule, daemonStatus: ScheduleDaemonStatus): string {
  const daemonText = daemonStatus.running
    ? `running${daemonStatus.pid ? ` (pid ${daemonStatus.pid})` : ""}`
    : "not running";
  return [
    `Schedule: ${schedule.name}`,
    `ID: ${schedule.id}`,
    `Type: ${schedule.cron ? "recurring" : "one-time"}`,
    `Cron: ${schedule.cron ?? "runs once immediately"}`,
    `Enabled: ${schedule.enabled ? "yes" : "no"}`,
    `Model: ${schedule.model}`,
    `Directory: ${schedule.directory}`,
    `Last run: ${schedule.lastRunAt ?? "never"}`,
    `Daemon: ${daemonText}`,
    "",
    "Instruction:",
    schedule.instruction,
  ].join("\n");
}

function ProcessLogsView({ t, content }: { t: Theme; content: string }) {
  const lines = cleanToolOutput(content).split("\n");
  const header = lines[0] || "";
  const body = lines.slice(1).join("\n").trim();

  return (
    <box paddingLeft={3} gap={0}>
      <text fg={t.textMuted}>
        {"→ "}
        {header}
      </text>
      {body ? (
        <box paddingLeft={2} marginTop={0}>
          <box backgroundColor={t.mdCodeBlockBg} paddingLeft={1} paddingRight={1}>
            <text fg={t.mdCodeBlockFg}>{truncateBlock(body, 15)}</text>
          </box>
        </box>
      ) : null}
    </box>
  );
}

/**
 * A folded run of quiet tool results: one summary line ("3 commands, 2 reads
 * · 1.2s") with a ctrl+e disclosure. Expanded, it renders the member rows.
 */
function ToolGroupView({
  t,
  modeColor,
  group,
  expanded,
}: {
  t: Theme;
  modeColor: string;
  group: Extract<TranscriptRowModel, { kind: "group" }>;
  expanded: boolean;
}) {
  const summary = summarizeCounts(group.counts);
  const duration = group.durationMs >= 100 ? ` · ${(group.durationMs / 1000).toFixed(1)}s` : "";

  if (expanded) {
    return (
      <box flexDirection="column" gap={1}>
        {group.entries.map(({ index, entry }) => (
          <MessageView key={index} entry={entry} t={t} modeColor={modeColor} expanded={false} />
        ))}
        <box paddingLeft={3}>
          <text fg={t.textDim}>
            {"ctrl+e "}
            <span style={{ fg: t.textMuted }}>collapse</span>
          </text>
        </box>
      </box>
    );
  }

  return (
    <box paddingLeft={3}>
      <text>
        <span style={{ fg: t.textMuted }}>{`▸ ${summary}${duration}  `}</span>
        <span style={{ fg: t.textDim }}>{"ctrl+e "}</span>
        <span style={{ fg: t.textMuted }}>expand</span>
      </text>
    </box>
  );
}

/**
 * A command's output, coloured by what each line means: a passing test, a
 * failed one, an added or removed diff line, a compiler complaint. Blocks over
 * the tone budget render as one plain text node, so a huge output costs the
 * same as before.
 */
function ToneText({ t, text }: { t: Theme; text: string }) {
  const lines = text.split("\n");
  if (!toneIsWorthIt(lines.length)) return <text fg={t.mdCodeBlockFg}>{text}</text>;
  const tones = classifyOutput(text);

  return (
    <text>
      {lines.map((line, i) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: output lines are positional and may repeat
        <span key={i} style={{ fg: toneColor(t, tones[i] ?? "plain") }}>
          {line}
          {i < lines.length - 1 ? "\n" : ""}
        </span>
      ))}
    </text>
  );
}

function toneColor(t: Theme, tone: OutputTone): string {
  switch (tone) {
    case "added":
    case "success":
      return t.diffAddedFg;
    case "removed":
    case "failure":
      return t.diffRemovedFg;
    case "hunk":
      return t.accent;
    case "warning":
      return t.warning;
    case "info":
      return t.textDim;
    default:
      return t.mdCodeBlockFg;
  }
}

/**
 * The rail glyph takes a colour from the kind of work the tool did, so a
 * transcript of tool rows can be scanned by activity before any label is
 * read: reads are blue, edits orange, searches pink, agents teal.
 */
function toolRailColor(t: Theme, name: string | undefined): string {
  switch (name ? toolRailTone(name) : "run") {
    case "read":
      return t.accent;
    case "write":
      return t.warning;
    case "search":
      return t.mdLinkText;
    case "agent":
      return t.subagentAccent;
    case "plan":
      return t.planTitle;
    default:
      return t.textMuted;
  }
}

/**
 * A tool row plus its output. Collapsed: the last few lines with a ctrl+e
 * hint. Expanded (via the shared expandedMessages mechanism): everything.
 */
function ToolOutputView({
  t,
  label,
  content,
  failed,
  error,
  expanded,
}: {
  t: Theme;
  label: string;
  content: string;
  failed?: boolean;
  error?: string;
  expanded: boolean;
}) {
  const body = toolOutputBody(content);
  const segments = splitCommandOutput(body);
  const totalLines = body ? body.split("\n").length : 0;
  const overBudget = totalLines > TOOL_OUTPUT_COLLAPSED_LINES;
  const { segments: shown, droppedLines } =
    expanded || !overBudget ? { segments, droppedLines: 0 } : keepTail(segments, TOOL_OUTPUT_COLLAPSED_LINES);
  // When the output carries a patch the patch is the subject: text around it
  // drops its panel so the tinted rows are the only block on the screen.
  const hasDiff = shown.some((segment) => segment.kind === "diff");

  return (
    <box gap={0}>
      <InlineTool t={t} pending={false} toolName="bash" glyph={toolGlyph("bash")} failed={failed} error={error}>
        {label}
      </InlineTool>
      {body && !failed ? (
        <box paddingLeft={5} flexShrink={0} flexDirection="column">
          {droppedLines > 0 ? (
            <text fg={t.textDim}>
              {"ctrl+e "}
              <span style={{ fg: t.textMuted }}>{`expand (${droppedLines} earlier lines)`}</span>
            </text>
          ) : null}
          {shown.map((segment, index) =>
            segment.kind === "diff" ? (
              <DiffView
                // biome-ignore lint/suspicious/noArrayIndexKey: output segments are positional and may repeat
                key={`diff-${index}`}
                t={t}
                diff={{
                  filePath: segment.filePath,
                  patch: segment.patch,
                  additions: segment.additions,
                  removals: segment.removals,
                  isNew: false,
                }}
                expanded={expanded}
                paddingLeft={0}
              />
            ) : (
              <box
                // biome-ignore lint/suspicious/noArrayIndexKey: output segments are positional and may repeat
                key={`text-${index}`}
                backgroundColor={hasDiff ? undefined : t.mdCodeBlockBg}
                paddingLeft={1}
                paddingRight={1}
              >
                <ToneText t={t} text={segment.text} />
              </box>
            ),
          )}
          {overBudget && expanded ? (
            <text fg={t.textDim}>
              {"ctrl+e "}
              <span style={{ fg: t.textMuted }}>collapse</span>
            </text>
          ) : null}
        </box>
      ) : null}
    </box>
  );
}

function ToolTextOutputView({ t, label, content }: { t: Theme; label: string; content: string }) {
  return (
    <box gap={0}>
      <InlineTool t={t} pending={false}>
        {label}
      </InlineTool>
      <box paddingLeft={5} marginTop={1} flexShrink={0}>
        <Markdown content={cleanToolOutput(content)} t={t} />
      </box>
    </box>
  );
}

function MediaAutoOpenView({ t, label, toolResult }: { t: Theme; label: string; toolResult: ToolResult }) {
  const media = toolResult.media ?? [];
  const openedRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    for (const asset of media) {
      if (!openedRef.current.has(asset.path)) {
        openedRef.current.add(asset.path);
        openMediaFile(asset.path);
      }
    }
  }, [media]);

  return (
    <box gap={0}>
      <InlineTool t={t} pending={false}>
        {label}
      </InlineTool>
    </box>
  );
}

function MediaToolResultView({ t, label, toolResult }: { t: Theme; label: string; toolResult: ToolResult }) {
  const media = toolResult.media ?? [];

  return (
    <box gap={0}>
      <InlineTool t={t} pending={false}>
        {label}
      </InlineTool>
      {toolResult.output ? (
        <box paddingLeft={5} marginTop={1} flexShrink={0}>
          <Markdown content={cleanToolOutput(toolResult.output)} t={t} />
        </box>
      ) : null}
      {media.length > 0 ? (
        <box paddingLeft={5} marginTop={toolResult.output ? 1 : 0} flexDirection="column">
          {media.map((asset) => (
            <box
              key={`${asset.path}-${asset.url ?? ""}-${asset.sourcePath ?? ""}-${asset.sourceUrl ?? ""}`}
              flexDirection="column"
            >
              <text fg={t.text}>{asset.path}</text>
              {asset.url ? <text fg={t.textMuted}>{`url: ${asset.url}`}</text> : null}
              {asset.sourcePath ? <text fg={t.textMuted}>{`source: ${asset.sourcePath}`}</text> : null}
              {asset.sourceUrl ? <text fg={t.textMuted}>{`source_url: ${asset.sourceUrl}`}</text> : null}
            </box>
          ))}
        </box>
      ) : null}
    </box>
  );
}

/* ── Slash Menu ──────────────────────────────────────────────── */

function bottomAlignedModalTop(height: number, panelHeight: number): number {
  return Math.max(2, Math.floor((height - panelHeight) / 2));
}

/* ── Update Modal ────────────────────────────────────────────── */

function SlashMenuModal({
  t,
  selectedIndex,
  width,
  height,
  searchQuery,
  filteredItems,
}: {
  t: Theme;
  selectedIndex: number;
  width: number;
  height: number;
  searchQuery: string;
  filteredItems: SlashMenuItem[];
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const item = filteredItems[selectedIndex];
    if (!item) return;
    // The first command of a section brings its heading into view too.
    const previous = filteredItems[selectedIndex - 1];
    if (!searchQuery && item.group && previous?.group !== item.group) {
      listRef.current?.scrollChildIntoView(`slash-heading-${item.group}`);
    }
    listRef.current?.scrollChildIntoView(`slash-${item.id}`);
  }, [selectedIndex, filteredItems, searchQuery]);

  const rows = slashMenuRows(filteredItems, searchQuery);
  const contentHeight = paletteContentHeight(slashMenuRowLines(rows));
  const maxH = Math.floor(height * 0.6);
  const panelHeight = Math.min(contentHeight, maxH);
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  // One command is one terminal line. Split the inner width into a fixed label
  // column plus the remainder for the description, and cut both here, so a long
  // skill name can never wrap and print over the row underneath it.
  const panelWidth = Math.min(78, width - 8);
  const innerWidth = Math.max(16, panelWidth - 4);
  const labelWidth = Math.min(34, Math.max(9, Math.floor(innerWidth * 0.48)));
  const descWidth = Math.max(0, innerWidth - labelWidth - 1);
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Commands"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          <text fg={t.text}>{searchQuery || <span style={{ fg: t.textMuted }}>{"Search..."}</span>}</text>
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0}>
          {rows.map((row) => {
            if (row.kind === "heading") {
              return (
                <box
                  key={`heading-${row.label}`}
                  id={`slash-heading-${row.label}`}
                  marginTop={row.first ? 0 : 1}
                  paddingLeft={2}
                  flexShrink={0}
                >
                  <text fg={t.textMuted}>{row.label}</text>
                </box>
              );
            }
            const { item, index: idx } = row;
            const isSelected = idx === selectedIndex;
            // Fit both columns before rendering. An untruncated label used to
            // wrap onto a second line and the description onto four, so rows
            // overlapped and the list read as garbage.
            const label = fitText(`/${item.label}`, labelWidth);
            const description = descWidth > 0 ? fitText(item.description, descWidth) : "";
            return (
              <box
                key={item.id}
                id={`slash-${item.id}`}
                backgroundColor={isSelected ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                flexShrink={0}
                flexDirection="row"
              >
                <box width={labelWidth} flexShrink={0}>
                  <text fg={isSelected ? t.selected : t.text}>{label}</text>
                </box>
                <box width={descWidth + 1} flexShrink={0} paddingLeft={1}>
                  <text fg={t.textMuted}>{description}</text>
                </box>
              </box>
            );
          })}
          {filteredItems.length === 0 && (
            <box paddingLeft={2}>
              <text fg={t.textMuted}>{"No commands match your search"}</text>
            </box>
          )}
        </scrollbox>
      </box>
    </box>
  );
}

function ConnectModal({
  t,
  width,
  height,
  selectedIndex,
  channels,
}: {
  t: Theme;
  width: number;
  height: number;
  selectedIndex: number;
  channels: { id: string; label: string; description: string }[];
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const ch = channels[selectedIndex];
    if (ch) listRef.current?.scrollChildIntoView(`connect-${ch.id}`);
  }, [selectedIndex, channels]);

  const panelHeight = Math.min(channels.length + 9, Math.floor(height * 0.5));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(56, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Connect"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          <text fg={t.textMuted}>{"Choose a channel"}</text>
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0}>
          {channels.map((ch, idx) => (
            <box
              key={ch.id}
              id={`connect-${ch.id}`}
              backgroundColor={idx === selectedIndex ? t.selectedBg : undefined}
              paddingLeft={2}
              paddingRight={2}
            >
              <box flexDirection="row" justifyContent="space-between">
                <text fg={idx === selectedIndex ? t.selected : t.text}>{ch.label}</text>
                <text fg={t.textMuted}>{ch.description}</text>
              </box>
            </box>
          ))}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={2} paddingBottom={1}>
          <text>
            <span style={{ fg: t.primary }}>{"enter "}</span>
            <span style={{ fg: t.textMuted }}>{"select  ·  "}</span>
            <span style={{ fg: t.primary }}>{"↑↓ "}</span>
            <span style={{ fg: t.textMuted }}>{"navigate  ·  "}</span>
            <span style={{ fg: t.primary }}>{"esc "}</span>
            <span style={{ fg: t.textMuted }}>{"close"}</span>
          </text>
        </box>
      </box>
    </box>
  );
}

function TelegramTokenModal({
  t,
  width,
  height,
  inputRef,
  error,
  onSubmit,
}: {
  t: Theme;
  width: number;
  height: number;
  inputRef: React.RefObject<TextareaRenderable | null>;
  error: string | null;
  onSubmit: () => void;
}) {
  const overlayBg = scrimColor(t);
  const panelWidth = Math.min(68, width - 6);
  const panelHeight = 14;
  const top = bottomAlignedModalTop(height, panelHeight);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Telegram bot token"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.text}>
            {"From @BotFather: /newbot, then paste the token here. Stored in ~/.cortex/cli/user-settings.json."}
          </text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <box backgroundColor={t.backgroundElement} paddingLeft={1} paddingRight={1} width="100%">
            <textarea
              ref={inputRef}
              onPaste={pasteHandlerFor(inputRef, true)}
              focused={true}
              placeholder="123456:ABC..."
              textColor={t.text}
              backgroundColor={t.backgroundElement}
              placeholderColor={t.textMuted}
              minHeight={1}
              maxHeight={3}
              wrapMode="word"
              keyBindings={TEXTAREA_KEYBINDINGS}
              onSubmit={onSubmit as unknown as () => void}
            />
          </box>
        </box>
        <box flexGrow={1} minHeight={0} />
        <box paddingLeft={2} paddingRight={2} paddingTop={2} paddingBottom={1}>
          {error ? (
            <text fg={t.diffRemovedFg}>{error}</text>
          ) : (
            <text>
              <span style={{ fg: t.primary }}>{"enter "}</span>
              <span style={{ fg: t.textMuted }}>{"save token  ·  "}</span>
              <span style={{ fg: t.primary }}>{"esc "}</span>
              <span style={{ fg: t.textMuted }}>{"close"}</span>
            </text>
          )}
        </box>
      </box>
    </box>
  );
}

/**
 * /telegram: Desktop's Telegram page as a terminal panel. Sections and rows
 * come from ui/telegram-panel.ts; ↑↓ moves, Enter toggles or acts.
 */
function TelegramPanel({
  t,
  width,
  height,
  status,
  index,
  note,
}: {
  t: Theme;
  width: number;
  height: number;
  status: TelegramBridgeStatus | null;
  index: number;
  note: string | null;
}) {
  const telegram = loadUserSettings().telegram;
  const rows = buildTelegramPanelRows(telegram, status);
  const selected = rows[index];
  const panelWidth = Math.min(78, width - 4);
  const valueWidth = 30;
  const pairing = currentPairingCode();
  const panelHeight = Math.min(height - 2, rows.length + 13 + (pairing ? 2 : 0));
  const top = bottomAlignedModalTop(height, panelHeight);
  let lastSection = "";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={scrimColor(t)}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Telegram"}</b>
          </text>
          <text fg={t.textMuted}>{describeBridgeStatus(status, Boolean(telegram?.botToken))}</text>
        </box>
        {pairing ? (
          <box paddingLeft={2} paddingRight={2} paddingTop={1} flexDirection="column" flexShrink={0}>
            <text>
              <span style={{ fg: t.textMuted }}>{"Send "}</span>
              <span style={{ fg: t.primary }}>
                <b>{`/pair ${pairing.code}`}</b>
              </span>
              <span
                style={{ fg: t.textMuted }}
              >{` to ${status?.botUsername ? `@${status.botUsername}` : "your bot"} from your phone.`}</span>
            </text>
          </box>
        ) : null}
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} flexGrow={1} minHeight={0}>
          {rows.map((row, i) => {
            const header = row.section !== lastSection ? row.section : null;
            lastSection = row.section;
            const isSel = i === index;
            const fg = row.disabled ? t.textDim : row.kind === "danger" ? t.diffRemovedFg : t.text;
            const valueFg = row.value === "On" ? t.planOptionCheck : t.textMuted;
            return (
              <box key={row.key} flexDirection="column" flexShrink={0}>
                {header ? <text fg={t.textMuted}>{header.toUpperCase()}</text> : null}
                <box flexDirection="row" backgroundColor={isSel ? t.selectedBg : undefined} paddingLeft={1}>
                  <text fg={isSel ? t.selected : fg}>{row.label}</text>
                  <box flexGrow={1} />
                  <text fg={row.disabled ? t.textDim : valueFg}>{row.value.slice(0, valueWidth)}</text>
                  <text> </text>
                </box>
              </box>
            );
          })}
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1} flexShrink={0} flexDirection="column">
          <text fg={note ? t.planBorder : t.textMuted}>{note ?? selected?.description ?? ""}</text>
          <text>
            <span style={{ fg: t.primary }}>{"↑↓ "}</span>
            <span style={{ fg: t.textMuted }}>{"move  ·  "}</span>
            <span style={{ fg: t.primary }}>{"enter "}</span>
            <span style={{ fg: t.textMuted }}>{"change  ·  "}</span>
            <span style={{ fg: t.primary }}>{"esc "}</span>
            <span style={{ fg: t.textMuted }}>{"close"}</span>
          </text>
        </box>
      </box>
    </box>
  );
}

function SlackTokenModal({
  t,
  width,
  height,
  field,
  inputRef,
  error,
  onSubmit,
}: {
  t: Theme;
  width: number;
  height: number;
  field: "bot" | "app";
  inputRef: React.RefObject<TextareaRenderable | null>;
  error: string | null;
  onSubmit: () => void;
}) {
  const overlayBg = scrimColor(t);
  const panelWidth = Math.min(68, width - 6);
  const panelHeight = 14;
  const top = bottomAlignedModalTop(height, panelHeight);
  const bot = field === "bot";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{bot ? "Slack bot token" : "Slack app token"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.text}>
            {bot
              ? "xoxb-… from OAuth & Permissions. Stored in ~/.cortex/cli/user-settings.json."
              : "xapp-… from Basic Information → App-Level Tokens (connections:write)."}
          </text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <box backgroundColor={t.backgroundElement} paddingLeft={1} paddingRight={1} width="100%">
            <textarea
              ref={inputRef}
              onPaste={pasteHandlerFor(inputRef, true)}
              focused={true}
              placeholder={bot ? "xoxb-..." : "xapp-..."}
              textColor={t.text}
              backgroundColor={t.backgroundElement}
              placeholderColor={t.textMuted}
              minHeight={1}
              maxHeight={3}
              wrapMode="word"
              keyBindings={TEXTAREA_KEYBINDINGS}
              onSubmit={onSubmit as unknown as () => void}
            />
          </box>
        </box>
        <box flexGrow={1} minHeight={0} />
        <box paddingLeft={2} paddingRight={2} paddingTop={2} paddingBottom={1} flexShrink={0}>
          {error ? (
            <text fg={t.diffRemovedFg}>{error}</text>
          ) : (
            <text>
              <span style={{ fg: t.primary }}>{"enter "}</span>
              <span style={{ fg: t.textMuted }}>{"save token  ·  "}</span>
              <span style={{ fg: t.primary }}>{"ctrl+v "}</span>
              <span style={{ fg: t.textMuted }}>{"paste  ·  "}</span>
              <span style={{ fg: t.primary }}>{"esc "}</span>
              <span style={{ fg: t.textMuted }}>{"close"}</span>
            </text>
          )}
        </box>
      </box>
    </box>
  );
}

function SlackPanel({
  t,
  width,
  height,
  status,
  index,
  note,
}: {
  t: Theme;
  width: number;
  height: number;
  status: SlackBridgeStatus | null;
  index: number;
  note: string | null;
}) {
  const slack = loadUserSettings().slack;
  const rows = buildSlackPanelRows(slack, status);
  const selected = rows[index];
  const panelWidth = Math.min(80, width - 4);
  const valueWidth = 30;
  const pairing = currentSlackPairingCode();
  const panelHeight = Math.min(height - 2, rows.length + 13 + (pairing ? 2 : 0));
  const top = bottomAlignedModalTop(height, panelHeight);
  let lastSection = "";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={scrimColor(t)}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Slack"}</b>
          </text>
          <text fg={t.textMuted}>{describeSlackStatus(status, Boolean(slack?.botToken && slack?.appToken))}</text>
        </box>
        {pairing ? (
          <box paddingLeft={2} paddingRight={2} paddingTop={1} flexDirection="column" flexShrink={0}>
            <text>
              <span style={{ fg: t.textMuted }}>{"Send "}</span>
              <span style={{ fg: t.primary }}>
                <b>{`pair ${pairing.code}`}</b>
              </span>
              <span style={{ fg: t.textMuted }}>{" in a DM to the app."}</span>
            </text>
          </box>
        ) : null}
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} flexGrow={1} minHeight={0}>
          {rows.map((row, i) => {
            const header = row.section !== lastSection ? row.section : null;
            lastSection = row.section;
            const isSel = i === index;
            const fg = row.disabled ? t.textDim : row.kind === "danger" ? t.diffRemovedFg : t.text;
            const valueFg = row.value === "On" ? t.planOptionCheck : t.textMuted;
            return (
              <box key={row.key} flexDirection="column" flexShrink={0}>
                {header ? <text fg={t.textMuted}>{header.toUpperCase()}</text> : null}
                <box flexDirection="row" backgroundColor={isSel ? t.selectedBg : undefined} paddingLeft={1}>
                  <text fg={isSel ? t.selected : fg}>{row.label}</text>
                  <box flexGrow={1} />
                  <text fg={row.disabled ? t.textDim : valueFg}>{row.value.slice(0, valueWidth)}</text>
                  <text> </text>
                </box>
              </box>
            );
          })}
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1} flexShrink={0} flexDirection="column">
          <text fg={note ? t.planBorder : t.textMuted}>{note ?? selected?.description ?? ""}</text>
          <text>
            <span style={{ fg: t.primary }}>{"↑↓ "}</span>
            <span style={{ fg: t.textMuted }}>{"move  ·  "}</span>
            <span style={{ fg: t.primary }}>{"enter "}</span>
            <span style={{ fg: t.textMuted }}>{"change  ·  "}</span>
            <span style={{ fg: t.primary }}>{"esc "}</span>
            <span style={{ fg: t.textMuted }}>{"close"}</span>
          </text>
        </box>
      </box>
    </box>
  );
}

/* ── Model Picker ────────────────────────────────────────────── */

interface PickerEntry {
  model: ModelInfo;
  provider: ProviderId;
  group: string;
  needsKey: boolean;
}

/** Flatten the catalog's groups into picker rows (catalogVersion only forces a re-read). */
function buildPickerEntries(_catalogVersion: number): PickerEntry[] {
  const keyed = new Map<string, boolean>();
  // Server-defined providers keep one key per provider, so look keys up per model there.
  const hasKey = (p: ProviderId, modelId: string) => {
    const cacheKey = p === "dynamic" ? (parseDynamicModelId(modelId)?.[0] ?? modelId) : p;
    if (!keyed.has(cacheKey)) keyed.set(cacheKey, Boolean(getModelApiKey(p, modelId)));
    return keyed.get(cacheKey) as boolean;
  };
  return getModelGroups().flatMap((g) =>
    g.models.map((model) => ({ model, provider: g.provider, group: g.label, needsKey: !hasKey(g.provider, model.id) })),
  );
}

/** Every word must match the model's name, id, group or provider, so "radox kimi" finds Kimi under Radox AI. */
function filterPickerEntries(entries: PickerEntry[], query: string): PickerEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return entries;
  return entries.filter((e) => {
    const haystack = `${e.model.name} ${e.model.id} ${e.group} ${PROVIDER_REGISTRY[e.provider].label}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

function ModelPickerModal({
  t,
  currentModel,
  selectedIndex,
  width,
  height,
  searchQuery,
  entries,
  reasoningEffortByModel,
}: {
  t: Theme;
  currentModel: string;
  selectedIndex: number;
  width: number;
  height: number;
  searchQuery: string;
  entries: PickerEntry[];
  reasoningEffortByModel: Record<string, ReasoningEffort>;
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const e = entries[selectedIndex];
    if (e) listRef.current?.scrollChildIntoView(`model-${e.provider}-${e.model.id}`);
  }, [selectedIndex, entries]);

  const groupCount = new Set(entries.map((e) => `${e.provider}:${e.group}`)).size;
  const selected = entries[selectedIndex];
  const selectedSupportsReasoning = !!selected && getSupportedReasoningEfforts(selected.model.id).length > 0;
  const contentHeight = paletteContentHeight(entries.length + groupCount);
  const maxH = Math.floor(height * 0.7);
  const panelHeight = Math.min(contentHeight, maxH);
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  let lastGroup = "";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(72, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Select model"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          <text fg={t.text}>
            {searchQuery || <span style={{ fg: t.textMuted }}>{"Search models or providers..."}</span>}
          </text>
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0}>
          {entries.map((e, idx) => {
            const isSelected = idx === selectedIndex;
            const current = e.model.id === currentModel;
            const groupKey = `${e.provider}:${e.group}`;
            const header = groupKey !== lastGroup;
            lastGroup = groupKey;
            const supportedReasoningEfforts = getSupportedReasoningEfforts(e.model.id);
            const reasoningEffort =
              getEffectiveReasoningEffort(e.model.id, reasoningEffortByModel[normalizeModelId(e.model.id)]) ?? "auto";
            const right = e.needsKey
              ? "needs key"
              : supportedReasoningEfforts.length > 0
                ? `[${reasoningEffort}]`
                : formatTokenCount(e.model.contextWindow);
            return (
              <box key={`${e.provider}-${e.model.id}`} flexDirection="column" width="100%">
                {header ? (
                  <box paddingLeft={2} paddingTop={idx === 0 ? 0 : 1}>
                    <text fg={t.textMuted}>{e.group}</text>
                  </box>
                ) : null}
                <box
                  id={`model-${e.provider}-${e.model.id}`}
                  backgroundColor={isSelected ? t.selectedBg : undefined}
                  paddingLeft={4}
                  paddingRight={2}
                  width="100%"
                  flexDirection="row"
                  justifyContent="space-between"
                >
                  <text fg={current ? t.accent : e.needsKey ? t.textMuted : isSelected ? t.selected : t.text}>
                    {e.model.name}
                  </text>
                  <text fg={isSelected ? t.primary : t.textDim}>{right}</text>
                </box>
              </box>
            );
          })}
          {entries.length === 0 && (
            <box paddingLeft={2}>
              <text fg={t.textMuted}>{"No models match your search"}</text>
            </box>
          )}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>
            {selected?.needsKey
              ? `enter add ${PROVIDER_REGISTRY[selected.provider].label} key  esc close`
              : selectedSupportsReasoning
                ? "left/right reasoning  enter select  esc close"
                : "enter select  esc close"}
          </text>
        </box>
      </box>
    </box>
  );
}

function SandboxPickerModal({
  t,
  currentMode,
  settings,
  focusIndex,
  editing,
  editBuffer,
  width,
  height,
}: {
  t: Theme;
  currentMode: SandboxMode;
  settings: SandboxSettings;
  focusIndex: number;
  editing: string | null;
  editBuffer: string;
  width: number;
  height: number;
}) {
  const visibleRows = getSandboxVisibleRows(currentMode);
  const panelHeight = Math.min(visibleRows.length + 6, Math.floor(height * 0.6));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(64, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Sandbox settings"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <scrollbox {...scrollbarStyle(t)} flexGrow={1} minHeight={0}>
          {visibleRows.map((row, idx) => {
            const focused = idx === focusIndex;
            const isEditing = editing === row.key;
            const display = row.getDisplay(currentMode, settings);
            return (
              <box
                key={row.key}
                backgroundColor={focused ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                width="100%"
              >
                <box width="100%" flexDirection="row" justifyContent="space-between">
                  <text fg={focused ? t.selected : t.text}>{row.label}</text>
                  {isEditing ? (
                    <text fg={t.accent}>
                      {editBuffer || row.placeholder || ""}
                      {"_"}
                    </text>
                  ) : row.type === "toggle" ? (
                    <text fg={focused ? t.primary : t.textMuted}>
                      {"< "}
                      {display}
                      {" >"}
                    </text>
                  ) : (
                    <text fg={focused ? t.primary : t.textMuted}>{display}</text>
                  )}
                </box>
              </box>
            );
          })}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>
            {editing
              ? "type value  enter confirm  esc cancel"
              : "arrows navigate  left/right toggle  enter edit  esc close"}
          </text>
        </box>
      </box>
    </box>
  );
}

function RecapPickerModal({
  t,
  enabled,
  width,
  height,
}: {
  t: Theme;
  enabled: boolean;
  width: number;
  height: number;
}) {
  const panelHeight = Math.min(7, Math.floor(height * 0.6));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  const display = formatRecapsEnabled(enabled);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(64, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Recap settings"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexGrow={1} minHeight={0}>
          <box backgroundColor={t.selectedBg} paddingLeft={2} paddingRight={2} width="100%">
            <box width="100%" flexDirection="row" justifyContent="space-between">
              <text fg={t.selected}>{"Recaps"}</text>
              <text fg={t.primary}>
                {"< "}
                {display}
                {" >"}
              </text>
            </box>
          </box>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"left/right toggle  enter cycle  esc close"}</text>
        </box>
      </box>
    </box>
  );
}

const BROWSER_MODE_LABELS: Record<BrowserMode, string> = {
  own: "My Chrome (signed in)",
  separate: "Separate test browser",
};

const BROWSER_MODE_HINTS: Record<BrowserMode, string> = {
  own: "Attaches to the Chrome you are already signed into.",
  separate: "Opens its own empty browser, with no sign-ins.",
};

function BrowserPickerModal({
  t,
  mode,
  index,
  width,
  height,
}: {
  t: Theme;
  mode: BrowserMode;
  index: number;
  width: number;
  height: number;
}) {
  const status = chromeStatus();
  const highlighted = BROWSER_MODES[index] ?? mode;
  const needsSetup = highlighted === "own" && !status.debugging;
  const panelHeight = Math.min(needsSetup ? 10 : 8, Math.floor(height * 0.6));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(68, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Browser for AI"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} flexDirection="column" paddingTop={1}>
          {BROWSER_MODES.map((option, optionIndex) => {
            const selected = option === mode;
            const active = optionIndex === index;
            return (
              <box
                key={option}
                backgroundColor={active ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                width="100%"
              >
                <box width="100%" flexDirection="row" justifyContent="space-between">
                  <text fg={active ? t.selected : t.textMuted}>
                    {active ? "> " : "  "}
                    {BROWSER_MODE_LABELS[option]}
                  </text>
                  {selected ? <text fg={t.primary}>{"selected"}</text> : null}
                </box>
              </box>
            );
          })}
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{BROWSER_MODE_HINTS[highlighted]}</text>
        </box>
        {needsSetup ? (
          <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
            <text fg={t.textMuted}>
              {"Remote debugging is off: open "}
              <b>{status.setupUrl}</b>
              {" in Chrome and allow it."}
            </text>
          </box>
        ) : null}
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"up/down select  enter save  esc close"}</text>
        </box>
      </box>
    </box>
  );
}

type ThemePickerRow = { kind: "header"; label: string } | { kind: "option"; index: number; label: string; id: string };

function buildThemePickerRows(): ThemePickerRow[] {
  const rows: ThemePickerRow[] = [];
  THEME_OPTIONS.forEach((option, index) => {
    if (option.group === "accessibility" && THEME_OPTIONS[index - 1]?.group !== "accessibility") {
      rows.push({ kind: "header", label: "Accessibility" });
    }
    rows.push({ kind: "option", index, label: option.label, id: option.id });
  });
  return rows;
}

const THEME_PICKER_ROWS = buildThemePickerRows();

function ThemePickerModal({
  t,
  selectedIndex,
  currentId,
  width,
  height,
}: {
  t: Theme;
  selectedIndex: number;
  currentId: string;
  width: number;
  height: number;
}) {
  // Title, footer and padding take 6 rows; the list scrolls to keep the highlight visible.
  const panelHeight = Math.min(THEME_PICKER_ROWS.length + 6, Math.max(8, height - 4));
  const visibleRows = Math.max(1, panelHeight - 6);
  const selectedRow = THEME_PICKER_ROWS.findIndex((row) => row.kind === "option" && row.index === selectedIndex);
  const start = Math.min(
    Math.max(0, selectedRow - Math.floor(visibleRows / 2)),
    Math.max(0, THEME_PICKER_ROWS.length - visibleRows),
  );
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(56, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Color theme"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexGrow={1} minHeight={0} flexDirection="column" paddingTop={1}>
          {THEME_PICKER_ROWS.slice(start, start + visibleRows).map((row) => {
            if (row.kind === "header") {
              return (
                <box key={`h-${row.label}`} paddingLeft={2}>
                  <text fg={t.text}>
                    <b>{row.label}</b>
                  </text>
                </box>
              );
            }
            const isSelected = row.index === selectedIndex;
            const isCurrent = row.id === currentId;
            return (
              <box
                key={row.id}
                flexDirection="row"
                justifyContent="space-between"
                backgroundColor={isSelected ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
              >
                <text fg={isSelected ? t.selected : t.text}>{row.label}</text>
                {isCurrent ? <text fg={t.accent}>{"current"}</text> : null}
              </box>
            );
          })}
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"up/down preview  enter apply  esc cancel"}</text>
        </box>
      </box>
    </box>
  );
}

function ProjectPickerModal({
  t,
  rows,
  query,
  selectedIndex,
  currentPath,
  width,
  height,
}: {
  t: Theme;
  rows: ProjectPickerRow[];
  query: string;
  selectedIndex: number;
  currentPath: string;
  width: number;
  height: number;
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const row = rows[selectedIndex];
    if (row) listRef.current?.scrollChildIntoView(`project-${row.path}`);
  }, [selectedIndex, rows]);

  const rowCount = Math.max(rows.length, 1);
  // Title + query line + hint on top of the list rows.
  const panelHeight = Math.min(rowCount + 8, Math.floor(height * 0.7));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(72, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Switch project"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} flexDirection="row" paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"> "}</text>
          {query ? (
            <>
              <text fg={t.text}>{query}</text>
              <text fg={t.accent}>{"█"}</text>
            </>
          ) : (
            <text fg={t.textDim}>{"type or paste a path to open any folder"}</text>
          )}
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0} paddingTop={1}>
          {rows.map((row, idx) => {
            const isSelected = idx === selectedIndex;
            const shortPath = row.path.replace(os.homedir(), "~");
            const displayPath = shortPath.length > 36 ? `…${shortPath.slice(-35)}` : shortPath;
            const isCurrent = !row.typed && row.path === currentPath;
            return (
              <box
                key={`project-${row.path}`}
                id={`project-${row.path}`}
                backgroundColor={isSelected ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                width="100%"
                flexDirection="row"
                justifyContent="space-between"
              >
                {row.typed ? (
                  <>
                    <text fg={isSelected ? t.selected : t.accent}>{`+ ${displayPath}`}</text>
                    <text fg={t.textDim}>{"open folder"}</text>
                  </>
                ) : (
                  <>
                    <text fg={isCurrent ? t.accent : isSelected ? t.selected : t.text}>
                      {row.name}
                      {isCurrent ? " (current)" : ""}
                    </text>
                    <text fg={t.textDim}>{displayPath}</text>
                  </>
                )}
              </box>
            );
          })}
          {rows.length === 0 && (
            <box paddingLeft={2}>
              <text fg={t.textMuted}>{"No matching projects — type a full path"}</text>
            </box>
          )}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"enter switch  esc close  ·  ctrl+v paste"}</text>
        </box>
      </box>
    </box>
  );
}

function isEscapeKey(key: KeyEvent): boolean {
  return (
    key.name === "escape" ||
    key.code === "Escape" ||
    key.baseCode === 27 ||
    key.sequence === "\u001b" ||
    key.raw === "\u001b"
  );
}

function sanitizeContent(raw: string): string {
  let s = raw.replace(/^[\s\n]*assistant:\s*/gi, "");
  s = s.replace(/\{"success"\s*:\s*(true|false)\s*,\s*"output"\s*:\s*"[\s\S]*$/m, "");
  return s.trim();
}
/** Keep the end of a path, which names the folder: "…/projects/my-app". */
function shortenPathStart(p: string, max: number): string {
  if (max < 8 || p.length <= max) return p.length <= Math.max(max, 8) ? p : `…${p.slice(-7)}`;
  return `…${p.slice(-(max - 1))}`;
}
