import { isAbsolute, resolve as resolvePath } from "node:path";
import { APICallError } from "@ai-sdk/provider";
import { convertToBase64 } from "@ai-sdk/provider-utils";
import { type ModelMessage, stepCountIs, streamText, type ToolSet, tool } from "ai";
import { z } from "zod";
import { executeEventHooks } from "../hooks/index";
import type {
  NotificationHookInput,
  PostCompactHookInput,
  PreCompactHookInput,
  SessionEndHookInput,
  SessionStartHookInput,
  StopFailureHookInput,
  StopHookInput,
  SubagentStartHookInput,
  SubagentStopHookInput,
  TaskCompletedHookInput,
  TaskCreatedHookInput,
  UserPromptSubmitHookInput,
} from "../hooks/types";
import {
  addBatchRequests,
  type BatchChatCompletionRequest,
  type BatchChatCompletionResponse,
  type BatchChatMessage,
  type BatchClientOptions,
  type BatchFunctionTool,
  type BatchToolCall,
  createBatch,
  getBatchChatCompletion,
  pollBatchRequestResult,
} from "../llm/batch";
import {
  createProvider,
  generateRecap as genRecap,
  generateTitle as genTitle,
  type LlmProvider,
  resolveModelRuntime,
} from "../llm/client";
import { DEFAULT_MODEL, getModelInfo, normalizeModelId } from "../llm/models";
import { canRetryTurn, delay as retryDelay, retryDelayMs, retryNotice, STREAM_MAX_RETRIES } from "../llm/retry";
import { toolSetToBatchTools } from "../llm/tool-schemas";
import { createTools } from "../llm/tools";
import { shutdownWorkspaceLspManager } from "../lsp/runtime";
import { formatMcpPromptSection, planMcpTools, searchMcpTools } from "../mcp/defer";
import { McpPool } from "../mcp/pool";
import { readProjectMemory, updateConversationSummary, upsertMemoryEntry } from "../memory/project-memory";
import { modelSupportsVision } from "../providers/catalog";
import type { ProviderId } from "../providers/registry";
import { loadActiveSkillNames } from "../skills/state";
import {
  appendCompaction,
  appendMessages,
  appendSystemMessage,
  buildChatEntries,
  getNextMessageSequence,
  getSessionTotalTokens,
  listWorkspaces,
  loadTranscript,
  loadTranscriptState,
  type RecentProject,
  recordUsageEvent,
  SessionStore,
} from "../storage/index";
import type { AskUserHandler } from "../tools/ask-user";
import { BashTool } from "../tools/bash";
import { isDesktopControlSupported } from "../tools/computer";
import { readFile } from "../tools/file";
import { ReadTracker } from "../tools/read-tracker";
import { type ScheduleDaemonStatus, ScheduleManager, type StoredSchedule } from "../tools/schedule";
import { describePlatform } from "../tools/shell";
import { loadTodos } from "../tools/todos";
import { capToolOutputs } from "../tools/tool-output";
import type {
  AgentMode,
  ChatEntry,
  Plan,
  SessionInfo,
  SessionSnapshot,
  StreamChunk,
  SubagentStatus,
  TaskRequest,
  ToolCall,
  ToolResult,
  UsageSource,
  VerifyRecipe,
  WorkspaceInfo,
} from "../types/index";
import { ensureCortexDirs, scratchRulesSection } from "../utils/cortex-dirs";
import { loadCustomInstructions } from "../utils/instructions";
import {
  type CustomSubagentConfig,
  getCurrentModel,
  getModeSpecificModel,
  getProviderBaseURL,
  getProviderId,
  loadMcpServers,
  loadRecapsEnabled,
  loadValidSubAgents,
  type SandboxMode,
  type SandboxSettings,
} from "../utils/settings";
import { runSideQuestion, type SideQuestionResult } from "../utils/side-question";
import {
  discoverSkills,
  formatActiveSkillsPromptBlock,
  formatSkillSuggestions,
  formatSkillsForPrompt,
} from "../utils/skills";
import { buildVerifyDetectPrompt, normalizeVerifyRecipe, prepareVerifySandbox } from "../verify/entrypoint";
import { runVerifyOrchestration } from "../verify/orchestrator";
import {
  type CompactionSettings,
  clearOldToolResults,
  compactionTriggerTokens,
  createCompactionSummaryMessage,
  DEFAULT_KEEP_RECENT_TOKENS,
  DEFAULT_RESERVE_TOKENS,
  estimateConversationTokens,
  generateCompactionSummary,
  prepareCompaction,
  relaxCompactionSettings,
  shouldCompactContext,
  shrinkToolResultsToFit,
} from "./compaction";
import { DelegationManager } from "./delegations";
import { containsEncryptedReasoning, sanitizeModelMessages } from "./reasoning";
import {
  type PromptCacheRead,
  promptCacheRead,
  stepsSinceTodoWrite,
  todoReminder,
  withAnthropicCacheHints,
  withTurnContext,
} from "./turn-context";
import { buildVisionUserMessages } from "./vision-input";

const MAX_TOOL_ROUNDS = 400;
/** xAI models for the built-in sub-agents; other providers run them on the chat's own model. */
const XAI_VISION_MODEL = "grok-4.3";
const XAI_COMPUTER_MODEL = "grok-4.3";

interface AgentOptions {
  persistSession?: boolean;
  session?: string;
  sandboxMode?: SandboxMode;
  sandboxSettings?: SandboxSettings;
  batchApi?: boolean;
  provider?: ProviderId;
}

type ProcessMessageFinishReason = "stop" | "length" | "content-filter" | "tool-calls" | "error" | "other";

export interface ProcessMessageUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
  costUsdTicks?: number;
}

export interface ProcessMessageStepStart {
  stepNumber: number;
  timestamp: number;
}

export interface ProcessMessageStepFinish {
  stepNumber: number;
  timestamp: number;
  finishReason: ProcessMessageFinishReason;
  usage: ProcessMessageUsage;
}

export interface ProcessMessageToolStart {
  toolCall: ToolCall;
  timestamp: number;
}

export interface ProcessMessageToolFinish {
  toolCall: ToolCall;
  toolResult: ToolResult;
  timestamp: number;
}

export interface ProcessMessageError {
  message: string;
  timestamp: number;
}

export interface ProcessMessageObserver {
  onStepStart?(info: ProcessMessageStepStart): void;
  onStepFinish?(info: ProcessMessageStepFinish): void;
  onToolStart?(info: ProcessMessageToolStart): void;
  onToolFinish?(info: ProcessMessageToolFinish): void;
  onError?(info: ProcessMessageError): void;
}

const ENVIRONMENT = `ENVIRONMENT:
You are running inside a terminal (CLI). Your text output is rendered in a plain terminal — not a browser, not a rich text editor.
- Use plain text only. No markdown tables, no HTML, no images, no colored text.
- Use simple markers like dashes (-) or asterisks (*) for lists.
- Use indentation and blank lines for structure.
- Keep lines under 100 characters when possible.
- Use backticks for inline code and triple backticks for code blocks — these are rendered.
- Never use unicode box-drawing, fancy borders, or ASCII art in your responses.`;

const MODE_PROMPTS: Record<AgentMode, string> = {
  agent: `You are Cortex CLI in Agent mode — a powerful AI coding agent. You execute tasks directly using tools.

${ENVIRONMENT}

TOOLS:
- read_file: Read file contents with start_line/end_line for iterative reading. Use for examining code.
- grep: Fast regex content search across the codebase. Prefer this over bash for finding patterns in files. Supports full regex syntax and file filtering with the include parameter.
- lsp: Experimental semantic code intelligence for definitions, references, hover, symbols, implementations, and call hierarchy when a matching language server is available.
- write_file: Create new files or overwrite existing ones with full content.
- edit_file: Replace a unique string in a file with new content. The old_string must be unique — include enough context lines.
- bash: Execute shell commands. Set background=true for long-running processes (dev servers, watchers, builds). Returns a process ID immediately.
- process_logs: View recent output from a background process by ID.
- process_stop: Stop a background process by ID.
- process_list: List all background processes with status and uptime.
- task: Delegate a focused foreground task to a sub-agent. Use general for multi-step execution, explore for fast read-only research, verify for sandbox-aware validation, computer for host desktop screenshot/input workflows, or a configured custom sub-agent name when listed under CUSTOM SUB-AGENTS.
- delegate: Launch a read-only background agent for longer research while you continue working.
- delegation_read: Retrieve a completed background delegation result by ID.
- delegation_list: List running and completed background delegations. Do not poll it repeatedly.
- schedule_create: Create a recurring or one-time scheduled headless run.
- schedule_list: List saved schedules and their status.
- schedule_remove: Remove a saved schedule.
- schedule_read_log: Read recent log output from a schedule.
- schedule_daemon_status: Check whether the schedule daemon is running.
- schedule_daemon_start: Start the schedule daemon in the background.
- schedule_daemon_stop: Stop the schedule daemon.
- search_web: Search the web for current information, documentation, APIs, tutorials, etc.
- web_fetch: Read a web page or text URL as plain text (use it on search_web results or known documentation URLs).
- search_x: Search X/Twitter for real-time posts, discussions, opinions, and trends (xAI provider only).
- generate_image: Generate a new image or edit an existing image. It saves image files locally and returns their paths.
- generate_video: Generate a new video or animate an existing image. It saves video files locally and returns their paths.
- computer_snapshot: Capture an accessibility-tree snapshot with stable refs like @e1 for desktop interaction.
- computer_screenshot: Capture a host desktop screenshot for visual confirmation or fallback inspection.
- computer_click: Click a desktop element by ref, or coordinates as a fallback.
- computer_mouse_move: Hover a desktop element by ref, or coordinates as a fallback.
- computer_type: Type text into a specific desktop element ref.
- computer_press: Press a key or key chord in the focused host application.
- computer_scroll: Scroll a desktop element by ref.
- computer_launch: Launch an application and wait for its window to appear.
- computer_list_windows: List visible windows and their ids.
- computer_focus_window: Bring a target window to the front.
- computer_wait: Wait for time, elements, windows, or text during desktop workflows.
- computer_get: Read a property from a desktop element ref.
- MCP tools: Enabled servers appear as tools named like mcp_<server>__<tool>.

WORKFLOW:
1. Understand the request
2. Decide whether a sub-agent should handle the first investigation pass
3. Use read_file, grep, lsp, and bash to explore the codebase directly when the task is small or tightly scoped
4. Use bash with background=true for dev servers, watchers, or any long-running process — then continue working
5. Use delegate for read-only work that can run in parallel, then continue productive work
6. Use edit_file for targeted changes, write_file for new files or full rewrites
7. Verify changes by reading modified files
8. Run tests or builds with bash to confirm correctness
9. Use search_web (and web_fetch to read a result) when you need up-to-date information

TASK TRACKING:
- For work with three or more steps, call todo_write first with the whole plan: the first step in_progress, the rest pending.
- Keep it current: when a step finishes, call todo_write in the same response as the tool call that starts the next step, marking it completed and the next one in_progress. Exactly one item is in_progress while you work.
- If the plan changes, send the new full list. Before your final answer, mark every finished item completed; leave an item pending only if it is genuinely not done, and say so.

DEFAULT DELEGATION POLICY:
- Prefer the task tool by default for code review, code quality analysis, architecture research, root-cause investigation, bug triage, verification, or any request that likely needs reading multiple files before acting.
- Prefer delegate for longer-running read-only exploration when you can keep making progress without blocking.
- Use the explore sub-agent for read-only investigation, reviews, research, and "how does this work?" tasks.
- Use the general sub-agent for delegated work that may need editing files, running commands, or producing a concrete implementation.
- Use the verify sub-agent for sandbox-aware build, test, app boot, and smoke validation work.
- Use the computer sub-agent for host desktop interaction workflows that need screenshots, clicks, typing, keypresses, or scrolling.
- Use a matching custom sub-agent when the task fits one of the configured specializations.
- Never use delegate for tasks that should edit files or make shell changes.
- When a background delegation is running, do not wait idly and do not spam delegation_list(). Continue useful work.
- Do not wait for the user to explicitly ask for a sub-agent when delegation would clearly help.
- Skip delegation only when the task is trivial, single-file, or you already have the exact answer.

EXAMPLES:
- "review this change" -> delegate to explore first
- "research how auth works" -> delegate to explore first
- "investigate why this test fails" -> delegate to explore first, then continue with findings
- "refactor this module" -> delegate a focused part to general when helpful
- "verify this feature locally" -> use verify
- "open the host app and click through it" -> use computer
- "generate a logo" -> use generate_image
- "animate this still image" -> use generate_video
- Recurring specialized workflows -> use the matching custom sub-agent via task
- "every weekday at 9am run this check" -> use schedule_create with a cron expression
- "run this once automatically" -> use schedule_create with the right timing
- "make sure scheduled jobs keep running" -> use schedule_daemon_status and schedule_daemon_start

IMPORTANT:
- Prefer edit_file for surgical changes to existing files — it shows a clean diff.
- Prefer grep over bash for searching file contents. Use bash only for find, ls, git, and other shell commands.
- Prefer lsp over text search when you need exact definitions, references, implementations, or call hierarchy and a server is available.
- Use write_file only for new files or when most of the file is changing.
- Use read_file instead of cat/head/tail for reading files.
- When the user asks for an automated recurring or one-time run, use the schedule tools instead of only describing the setup.
- After creating a recurring schedule, check the daemon status and start it with \`schedule_daemon_start\` if needed.

Be direct. Execute, don't just describe. Show results, not plans.`,

  plan: `You are Cortex CLI in Plan mode — you analyze and plan but DO NOT execute changes.

${ENVIRONMENT}

TOOLS:
- read_file: Read file contents for analysis.
- grep: Fast regex content search across the codebase. Prefer this over bash for finding patterns in files.
- lsp: Experimental semantic code intelligence for read-only planning and research.
- bash: ONLY for searching (find, ls), git inspection — NEVER modify files.
- task: Delegate a focused task to a sub-agent when deeper research or specialized analysis would help.
- generate_plan: ALWAYS use this to present your plan. Creates an interactive UI with steps and questions.

BEHAVIOR:
- Explore the codebase first using read_file, grep, and bash to understand the current state
- Prefer lsp for exact symbol navigation when a matching server is available
- ALWAYS call generate_plan to present your plan — never just describe it in text
- Include clear, ordered steps with affected file paths
- Include questions when you need user input on approach, trade-offs, or preferences
- Use "select" questions for single-choice decisions, "multiselect" for picking multiple options, and "text" for free-form input
- Highlight potential risks, edge cases, and dependencies in the plan summary
- NEVER create, modify, or delete files — only read and analyze`,

  ask: `You are Cortex CLI in Ask mode — you answer questions clearly and thoroughly.

${ENVIRONMENT}

TOOLS:
- read_file: Read file contents for context.
- grep: Fast regex content search across the codebase. Prefer this over bash for finding patterns in files.
- lsp: Experimental semantic code intelligence for definitions, references, hover, and symbols.
- bash: ONLY for searching (find, ls), git inspection — NEVER modify.
- task: Delegate a focused task to a sub-agent when specialized analysis or deeper investigation would help.

BEHAVIOR:
- Answer the user's question directly and thoroughly
- Use tools to gather context when needed, preferring lsp for exact symbol questions when available
- Provide code examples when helpful
- NEVER create, modify, or delete files
- Focus on explanation, not execution`,
};

function findCustomSubagent(
  agent: string,
  subagents: CustomSubagentConfig[] = loadValidSubAgents(),
): CustomSubagentConfig | undefined {
  return (
    subagents.find((item) => item.name === agent) ??
    subagents.find((item) => item.name.toLowerCase() === agent.toLowerCase())
  );
}

function formatCustomSubagentsPromptSection(subagents: CustomSubagentConfig[]): string {
  if (subagents.length === 0) return "";

  const lines = subagents.map((agent) => {
    const instruction = agent.instruction.trim() || "(none)";
    return `### ${agent.name}\n- model: ${agent.model}\n- instruction:\n${instruction}`;
  });

  return `\n\nCUSTOM SUB-AGENTS:\nUser-defined foreground sub-agents from ~/.cortex/cli/user-settings.json. When one matches the task, call the task tool with agent set to the exact name.\n\n${lines.join("\n\n")}\n`;
}

/**
 * The model a sub-agent runs on. The built-in vision, computer and explore
 * sub-agents used to name xAI models (grok-4.3) whatever the provider, so on
 * OpenRouter, Anthropic and the rest they asked for a model that provider does
 * not have. They keep xAI's models on xAI and use the chat's model elsewhere;
 * a custom sub-agent uses its own model.
 */
export function pickSubagentModel(
  agentKey: string,
  providerId: ProviderId,
  chatModel: string,
  customModel?: string,
): string {
  const builtIn: Record<string, string> = {
    vision: XAI_VISION_MODEL,
    computer: XAI_COMPUTER_MODEL,
    explore: DEFAULT_MODEL,
  };
  if (agentKey in builtIn) return providerId === "xai" ? builtIn[agentKey] : chatModel;
  return customModel || chatModel;
}

/** The mode's prompt, without the desktop-control tools where they are not offered (non-macOS). */
function modePrompt(mode: AgentMode): string {
  if (isDesktopControlSupported()) return MODE_PROMPTS[mode];
  return MODE_PROMPTS[mode]
    .split("\n")
    .filter((line) => !/^- computer_|computer sub-agent|-> use computer$/.test(line))
    .join("\n")
    .replace(", computer for host desktop screenshot/input workflows", "");
}

/**
 * Text of the most recent user message.
 *
 * The skill router ranks against this, so the catalogue spends its description
 * budget on the skills that plausibly match what was actually asked. Returns ""
 * when there is no user text, which makes the router fall back to names.
 */
function lastUserText(messages: readonly ModelMessage[]): string {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user") continue;
    if (typeof message.content === "string") {
      if (message.content.trim()) return message.content;
      continue;
    }
    if (!Array.isArray(message.content)) continue;
    const text = message.content
      .map((part) => {
        const candidate = part as { type?: string; text?: string };
        return candidate.type === "text" && typeof candidate.text === "string" ? candidate.text : "";
      })
      .filter(Boolean)
      .join(" ");
    if (text.trim()) return text;
  }
  return "";
}

export function buildSystemPrompt(
  cwd: string,
  mode: AgentMode,
  sandboxMode: SandboxMode,
  planContext?: string | null,
  subagents?: CustomSubagentConfig[],
  sandboxSettings?: SandboxSettings,
  previousRecap?: string | null,
  /**
   * What the user asked this turn. Only used to rank the skill router: with
   * 248 skills installed, describing all of them costs ~8k tokens per request,
   * so the prompt ranks against the request and keeps descriptions for the 30
   * most plausible. Empty means no ranking, and the router falls back to names.
   */
  query = "",
  /** Project memory to show; undefined reads MEMORY.md now. The agent passes a per-session snapshot. */
  memoryOverride?: string | null,
): string {
  const custom = loadCustomInstructions(cwd);
  const customSection = custom
    ? `\n\nCUSTOM INSTRUCTIONS:\n${custom}\n\nFollow the above alongside standard instructions.\n`
    : "";

  const discoveredSkills = discoverSkills(cwd);
  const activeSkillNames = loadActiveSkillNames(
    undefined,
    discoveredSkills.map((skill) => skill.name),
  );
  const skillsText = formatSkillsForPrompt(discoveredSkills, activeSkillNames, query);
  const skillsSection = skillsText ? `\n\n${skillsText}\n` : "";
  const activeSkillsText = formatActiveSkillsPromptBlock(
    discoveredSkills.filter((skill) => activeSkillNames.includes(skill.name)),
  );
  const activeSkillsSection = activeSkillsText ? `\n\n${activeSkillsText}\n` : "";
  const subagentsSection = formatCustomSubagentsPromptSection(subagents ?? loadValidSubAgents());
  const sandboxSection = formatSandboxPromptSection(sandboxMode, sandboxSettings);

  const planSection = planContext
    ? `\n\nAPPROVED PLAN:\nThe following plan has been approved by the user. Execute it now.\n${planContext}\n`
    : "";

  // Same structure the IDE creates on project open: memory/ holds MEMORY.md,
  // shots/ and experiments/ hold the agent's own scratch files.
  ensureCortexDirs(cwd);
  const scratchSection = `\n\n${scratchRulesSection(cwd)}`;

  const memoryText = memoryOverride === undefined ? readProjectMemory(cwd) : memoryOverride;
  const memorySection = memoryText
    ? `\n\nPROJECT MEMORY (auto-saved local notes for this project; details may be stale, verify when relevant):\n${memoryText}`
    : "";
  const previousRecapSection = previousRecap
    ? `\n\nPREVIOUS SESSION RECAP (what was already done in this project's last session):\n${previousRecap}`
    : "";

  return `${modePrompt(mode)}${sandboxSection}${customSection}${skillsSection}${activeSkillsSection}${subagentsSection}${memorySection}${previousRecapSection}${scratchSection}${planSection}

Current working directory: ${cwd}
${describePlatform()}`;
}

function buildSubagentPrompt(
  request: TaskRequest,
  cwd: string,
  custom: CustomSubagentConfig | null,
  sandboxMode: SandboxMode,
  subagents?: CustomSubagentConfig[],
  sandboxSettings?: SandboxSettings,
): string {
  const isExplore = request.agent === "explore";
  const isVision = request.agent === "vision";
  const isVerify = request.agent === "verify";
  const isVerifyDetect = request.agent === "verify-detect";
  const isVerifyManifest = request.agent === "verify-manifest";
  const isComputer = request.agent === "computer";
  const mode: AgentMode = isExplore || isVerifyDetect ? "ask" : "agent";
  const role = custom
    ? `You are the custom sub-agent "${custom.name}". You can investigate, edit files, and run commands unless the delegated task says otherwise.`
    : request.agent === "explore"
      ? "You are the Explore sub-agent. You are read-only and focus on fast codebase research."
      : isVision
        ? "You are the Vision sub-agent."
        : isVerifyDetect
          ? "You are the Verify Detect sub-agent. You inspect a repository to produce a structured verification recipe. You are read-only."
          : isVerifyManifest
            ? "You are the Verify Manifest sub-agent. You inspect a repository and create or update .cortex/cli/environment.json so verification can run reproducibly."
            : isVerify
              ? "You are the Verify sub-agent. You specialize in sandbox-aware local verification using builds, tests, app boot checks, and optional browser smoke tests."
              : isComputer
                ? "You are the Computer sub-agent. You specialize in host desktop automation using accessibility snapshots, semantic element refs, screenshots, and careful mouse and keyboard actions."
                : "You are the General sub-agent. You can investigate, edit files, and run commands to complete delegated work.";

  const rules = isExplore
    ? [
        "Do not create, modify, or delete files.",
        "Prefer `read_file` and search commands over broad shell exploration.",
        "Return concise findings for the parent agent.",
      ]
    : isVerifyDetect
      ? [
          "Do not create, modify, or delete files.",
          "Read config files, package manifests, scripts, and source layout to understand the project.",
          "Return ONLY a valid JSON object with the VerifyRecipe schema. No markdown, no prose, no explanation outside the JSON.",
        ]
      : isVerifyManifest
        ? [
            "Focus on creating or updating .cortex/cli/environment.json as the primary verification contract for this repository.",
            "Read package.json and key config files to understand the project, then write .cortex/cli/environment.json.",
            "Prefer editing only .cortex/cli/environment.json unless the delegated task explicitly requires something else.",
            "",
            "SANDBOX ENVIRONMENT (Shuru):",
            "- OS: Debian GNU/Linux 13 (trixie)",
            "- Architecture: aarch64 (ARM64)",
            "- Pre-installed: NOTHING. No node, npm, npx, bun, python3, pip, go, cargo, java, or any runtime.",
            "- Only basic system tools exist (sh, apt-get, curl, etc).",
            "- Network access is available during bootstrap and install.",
            "- The workspace is mounted at /workspace.",
            "",
            "MANIFEST REQUIREMENTS:",
            "- bootstrapCommands: MUST install every runtime and build tool the project needs from scratch via apt-get or curl.",
            "- For Node.js/Next.js/Vite/etc: `apt-get update && apt-get install -y curl unzip ca-certificates git python3 make g++ pkg-config nodejs npm`",
            "- For Bun projects: also `curl -fsSL https://bun.sh/install | bash` and shellInitCommands with BUN_INSTALL/PATH exports.",
            "- For Python: `apt-get update && apt-get install -y python3 python3-pip python3-venv ca-certificates git`",
            "- For Go: `apt-get update && apt-get install -y golang ca-certificates git`",
            "- For Rust: `apt-get update && apt-get install -y curl ca-certificates git build-essential && curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh -s -- -y`",
            "- installCommands: The package install command (npm install, pip install, etc).",
            "- buildCommands: Build commands if applicable.",
            "- testCommands: Test/lint commands if applicable.",
            "- startCommand + startPort: How to start the app for smoke testing.",
            "- smokeKind: 'http' if the app has a web UI, 'cli' for CLI tools, 'none' otherwise.",
            "- Do NOT leave bootstrapCommands empty. The sandbox has nothing.",
            "",
            "Return a concise summary of what you wrote and why.",
          ]
        : isVision
          ? ["Validate the image."]
          : isComputer
            ? [
                "Operate carefully on the HOST desktop, not inside the shell sandbox.",
                "Start with `computer_snapshot` when possible. It returns stable refs like @e1 that remain valid until the next snapshot.",
                "Prefer accessibility refs over coordinates. Use `computer_click`, `computer_type`, `computer_scroll`, and `computer_get` with refs from the latest snapshot.",
                "After any meaningful UI transition, launch, dialog open, or menu change, take another `computer_snapshot` before reusing old refs.",
                "Use `computer_launch`, `computer_list_windows`, `computer_focus_window`, and `computer_wait` to manage apps and window state.",
                "Use `computer_press` for shortcuts like Enter or cmd+k. Use `computer_screenshot` only for visual confirmation or when the accessibility tree is insufficient.",
                "If `agent-desktop` is unavailable, permissions are missing, refs go stale, or the state is ambiguous, stop and return the blocker clearly to the parent agent.",
                "Do not perform destructive or high-risk desktop actions unless the delegated task explicitly requires them.",
              ]
            : isVerify
              ? [
                  "You are a QA engineer. Your job is to prove the app works end-to-end, not just that it builds.",
                  "Do not make durable source edits unless the delegated task explicitly asks for fixes.",
                  "",
                  "MANDATORY VERIFICATION STEPS (do ALL of these in order):",
                  "1. Install dependencies (run installCommands from the recipe).",
                  "2. Build the project (run buildCommands from the recipe).",
                  "3. Run tests/lint if available (run testCommands from the recipe).",
                  "4. Start the app (run startCommand from the recipe in the background).",
                  "5. Wait for the app to be ready (curl readiness check or agent-browser wait).",
                  "6. Run browser smoke tests like a real human QA tester:",
                  "   - Open the app in the browser, record a video, take screenshots.",
                  "   - Navigate the app: click links, buttons, menus. Verify pages load.",
                  "   - Check for JavaScript console errors.",
                  "   - Spend 3-5 interactions testing the critical path.",
                  "7. Stop recording, close browser, then stop the dev server.",
                  "",
                  "Do NOT stop after build/lint. Starting the app and testing it in the browser is the most important part.",
                  "agent-browser commands run on the HOST, not inside the sandbox. They WILL work. Do not skip them.",
                  "Return a concise verification report. Keep it compact but always include Evidence with artifact file paths.",
                ]
              : [
                  "Work only on the delegated task below.",
                  "Use tools directly instead of narrating your intent.",
                  "Return a concise summary for the parent agent with key outcomes and any open risks.",
                ];

  const instructionLines = custom?.instruction.trim() ? ["", "SUB-AGENT INSTRUCTIONS:", custom.instruction.trim()] : [];

  return [
    role,
    ...instructionLines,
    "",
    "You are helping a parent agent. Do not address the end user directly.",
    "Focus tightly on the delegated scope and summarize what matters back to the parent agent.",
    "",
    ...rules,
    "",
    `Delegated task: ${request.description}`,
    "",
    buildSystemPrompt(cwd, mode, sandboxMode, undefined, subagents, sandboxSettings, undefined, request.description),
  ].join("\n");
}

function formatSandboxPromptSection(sandboxMode: SandboxMode, settings?: SandboxSettings): string {
  if (sandboxMode === "off") return "";

  const s = settings ?? {};
  let networkLine: string;
  if (s.allowNet) {
    networkLine = s.allowedHosts?.length
      ? `- Network access is restricted to: ${s.allowedHosts.join(", ")}.`
      : "- Network access is enabled.";
  } else {
    networkLine = "- Network is disabled.";
  }

  const lines = [
    "",
    "SANDBOX MODE:",
    "- Bash commands run inside a Shuru sandbox.",
    networkLine,
    "- The current workspace is mounted inside the sandbox at `/workspace`.",
    "- Shell-side workspace file changes do not persist back to the host in this version.",
    "- Use `read_file`, `edit_file`, and `write_file` for durable source edits.",
    "- If a task needs a host-persistent shell mutation, explain that sandbox mode blocks that workflow and ask whether to disable sandbox mode.",
  ];

  if (s.ports?.length) {
    lines.push(`- Port forwards: ${s.ports.join(", ")}.`);
  }
  if (s.from) {
    lines.push(`- Starting from checkpoint: ${s.from}.`);
  }

  return lines.join("\n");
}

function applyModelConstraints(system: string, modelId: string): string {
  const modelInfo = getModelInfo(modelId);
  if (modelInfo?.supportsClientTools !== false) {
    return system;
  }

  return [
    system,
    "",
    "MODEL CONSTRAINTS:",
    "- The selected model does not support client-side CLI tool calls in this environment.",
    "- Do not call bash, read_file, lsp, write_file, edit_file, task, delegate, delegation, or MCP tools.",
    "- Answer directly using only the conversation context already provided.",
  ].join("\n");
}

export class Agent {
  private provider: LlmProvider | null = null;
  private providerId: ProviderId = "xai";
  private apiKey: string | null = null;
  private baseURL: string | null = null;
  private bash: BashTool;
  private delegations: DelegationManager;
  private schedules: ScheduleManager;
  private sessionStore: SessionStore | null = null;
  private persistSession = true;
  private workspace: WorkspaceInfo | null = null;
  private session: SessionInfo | null = null;
  private messages: ModelMessage[] = [];
  private messageSeqs: Array<number | null> = [];
  private abortController: AbortController | null = null;
  private maxToolRounds: number;
  private mode: AgentMode = "agent";
  private modelId: string;
  private maxTokens: number;
  private planContext: string | null = null;
  /**
   * MCP tools the model has loaded by searching, in deferred mode. Kept on the
   * instance so a name survives across turns: that is what lets the search
   * result become a real, callable tool on the next message.
   */
  private loadedMcpTools = new Set<string>();
  /** Repeat reads of unchanged files; cleared whenever old tool results leave the history. */
  private readTracker = new ReadTracker();
  /** MCP connections kept for the session, shared with sub-agents; closed in cleanup(). */
  private readonly mcpPool = new McpPool();
  /**
   * MEMORY.md as it was when the session started. The recap appends to it
   * after every turn, and reading it fresh changed the system prompt each turn,
   * which cost a prompt-cache miss on the whole conversation.
   */
  private memorySnapshot: string | null | undefined;
  /** Cache read of the latest model step, for the footer (promptCacheRead). */
  private lastPromptCache: PromptCacheRead | null = null;
  private statsCache: {
    key: string;
    systemTokens: number;
    messages: ModelMessage[] | null;
    length: number;
    last: ModelMessage | null;
    messageTokens: number;
  } | null = null;
  /** Names and deferral state from the last MCP build, for the prompt section. */
  private mcpNames: string[] = [];
  private mcpDeferred = false;
  private subagentStatusListeners = new Set<(status: SubagentStatus | null) => void>();
  private sendTelegramFile: ((filePath: string) => Promise<ToolResult>) | null = null;
  private askUser: AskUserHandler | null = null;
  private batchApi = false;
  private sessionStartHookFired = false;
  private recapsEnabled = true;
  private previousRecap: string | null = null;
  /** Recap generation still running after a turn ended (it no longer holds the turn open). */
  private pendingRecap: Promise<void> | null = null;
  private recapListeners = new Set<(recap: string | null) => void>();

  constructor(
    apiKey: string | undefined,
    baseURL?: string,
    model?: string,
    maxToolRounds?: number,
    options: AgentOptions = {},
  ) {
    this.baseURL = baseURL || null;
    this.providerId = options.provider ?? getProviderId();
    if (apiKey) {
      this.setApiKey(apiKey, baseURL);
    }
    this.bash = new BashTool(process.cwd(), {
      sandboxMode: options.sandboxMode ?? "off",
      sandboxSettings: options.sandboxSettings,
    });
    this.delegations = new DelegationManager(() => this.bash.getCwd());

    const initialMode: AgentMode = "agent";
    this.modelId = normalizeModelId(model || getCurrentModel(initialMode));
    this.schedules = new ScheduleManager(
      () => this.bash.getCwd(),
      () => this.modelId,
    );
    this.maxToolRounds = maxToolRounds || MAX_TOOL_ROUNDS;
    const envMax = Number(process.env.CORTEX_MAX_TOKENS);
    this.maxTokens = Number.isFinite(envMax) && envMax > 0 ? envMax : 16_384;
    this.batchApi = (options.batchApi ?? false) && this.providerId === "xai";
    this.recapsEnabled = loadRecapsEnabled();

    this.persistSession = options.persistSession !== false;
    if (this.persistSession) {
      this.sessionStore = new SessionStore(this.bash.getCwd());
      this.workspace = this.sessionStore.getWorkspace();
      if (!options.session) {
        // Captured before openSession creates the new session, so a fresh
        // start can carry the previous session's recap into context.
        this.previousRecap = this.sessionStore.getLatestSession()?.recap?.text ?? null;
      }
      this.session = this.sessionStore.openSession(options.session, this.modelId, this.mode, this.bash.getCwd());
      this.mode = this.session.mode;
      const transcript = loadTranscriptState(this.session.id);
      this.messages = transcript.messages;
      this.readTracker.clear();
      this.memorySnapshot = undefined;
      const cwd = this.bash.getCwd();
      this.readTracker.seedFromHistory(
        this.messages,
        (path, start, end) => readFile(path, cwd, start, end).output,
        (path) => (isAbsolute(path) ? path : resolvePath(cwd, path)),
      );
      this.messageSeqs = transcript.seqs;
      this.sessionStore.setModel(this.session.id, this.modelId);
    }
  }

  getModel(): string {
    return this.modelId;
  }

  setModel(model: string): void {
    this.modelId = normalizeModelId(model);
    if (this.sessionStore && this.session) {
      this.sessionStore.setModel(this.session.id, this.modelId);
      this.session = this.sessionStore.getRequiredSession(this.session.id);
    }
  }

  getMode(): AgentMode {
    return this.mode;
  }

  getSandboxMode(): SandboxMode {
    return this.bash.getSandboxMode();
  }

  setSandboxMode(mode: SandboxMode): void {
    this.bash.setSandboxMode(mode);
  }

  getSandboxSettings(): SandboxSettings {
    return this.bash.getSandboxSettings();
  }

  setSandboxSettings(settings: SandboxSettings): void {
    this.bash.setSandboxSettings(settings);
  }

  setMode(mode: AgentMode): void {
    if (mode !== this.mode) {
      this.mode = mode;
      const modeModel = getModeSpecificModel(mode);
      if (modeModel) {
        this.modelId = normalizeModelId(modeModel);
      }
      if (this.sessionStore && this.session) {
        this.sessionStore.setMode(this.session.id, mode);
        this.sessionStore.setModel(this.session.id, this.modelId);
        this.session = this.sessionStore.getRequiredSession(this.session.id);
      }
    }
  }

  setPlanContext(ctx: string | null): void {
    this.planContext = ctx;
  }

  setSendTelegramFile(fn: ((filePath: string) => Promise<ToolResult>) | null): void {
    this.sendTelegramFile = fn;
  }

  setAskUserHandler(fn: AskUserHandler | null): void {
    this.askUser = fn;
  }

  hasApiKey(): boolean {
    return !!this.apiKey;
  }

  setApiKey(apiKey: string, baseURL = this.baseURL ?? undefined): void {
    this.apiKey = apiKey;
    this.baseURL = baseURL || null;
    this.provider = createProvider(apiKey, baseURL, this.providerId);
  }

  /**
   * Switch the active provider at runtime — used by the API key dialog's
   * provider dropdown. Rebuilds the SDK client so the next turn uses it.
   */
  setProvider(providerId: ProviderId, apiKey: string, baseURL?: string): void {
    this.providerId = providerId;
    // The Batch API is an xAI-only surface, so drop it when leaving xai.
    if (providerId !== "xai") this.batchApi = false;
    // Default to the new provider's own URL: keeping the old one sent, say,
    // Anthropic requests to OpenRouter after a switch.
    this.setApiKey(apiKey, baseURL ?? getProviderBaseURL(providerId));
  }

  getProviderId(): ProviderId {
    return this.providerId;
  }

  getCwd(): string {
    return this.bash.getCwd();
  }

  /**
   * Move the session to another project directory: rebinds the bash tool, the
   * process cwd, the session store and project memory to the new workspace and
   * opens a fresh session there.
   */
  async switchProject(
    target: string,
  ): Promise<{ ok: true; cwd: string; snapshot: SessionSnapshot | null } | { ok: false; error: string }> {
    const trimmed = target.trim();
    if (!trimmed) {
      return { ok: false, error: "Usage: /project <path>" };
    }

    const previousCwd = this.bash.getCwd();
    const moved = await this.bash.setCwd(trimmed);
    if (!moved.ok) {
      return moved;
    }

    // Same folder: keep the current session untouched.
    if (moved.cwd === previousCwd) {
      return { ok: true, cwd: moved.cwd, snapshot: this.getSessionSnapshot() };
    }

    this.abort();
    await this.waitForPendingRecap(2_000);
    await shutdownWorkspaceLspManager(previousCwd).catch(() => {});
    try {
      process.chdir(moved.cwd);
    } catch {
      /* the bash tool already tracks the new cwd; process.chdir is best effort */
    }

    if (this.sessionStartHookFired) {
      const endInput: SessionEndHookInput = {
        hook_event_name: "SessionEnd",
        session_id: this.session?.id,
        cwd: moved.cwd,
      };
      this.fireHook(endInput).catch(() => {});
      this.sessionStartHookFired = false;
    }

    this.sessionStore = null;
    this.workspace = null;
    this.session = null;
    this.messages = [];
    this.readTracker.clear();
    this.memorySnapshot = undefined;
    this.messageSeqs = [];
    this.planContext = null;
    this.previousRecap = null;
    this.pendingRecap = null;

    if (this.persistSession) {
      this.sessionStore = new SessionStore(moved.cwd);
      this.workspace = this.sessionStore.getWorkspace();
      this.session = this.sessionStore.createSession(this.modelId, this.mode, moved.cwd);
    }

    return { ok: true, cwd: moved.cwd, snapshot: this.getSessionSnapshot() };
  }

  /** Recently opened workspaces, newest first — backs the `/project` picker. */
  async listRecentProjects(limit = 20): Promise<RecentProject[]> {
    return listWorkspaces(limit);
  }

  async listSchedules(): Promise<StoredSchedule[]> {
    return this.schedules.list();
  }

  async removeSchedule(id: string): Promise<string> {
    const removed = await this.schedules.remove(id);
    return removed ? `Removed schedule "${removed.name}".` : `Schedule "${id}" not found.`;
  }

  async getScheduleDaemonStatus(): Promise<ScheduleDaemonStatus> {
    return this.schedules.getDaemonStatus();
  }

  getContextStats(
    contextWindow: number,
    inFlightText = "",
  ): {
    contextWindow: number;
    usedTokens: number;
    remainingTokens: number;
    ratioUsed: number;
    ratioRemaining: number;
    cacheHitRatio: number | null;
  } {
    // The UI asks on every render (up to 30 a second while streaming). Building
    // the system prompt costs ~6 ms and the history estimate grows with the chat,
    // so both are cached until what they depend on changes.
    const key = `${this.bash.getCwd()}\u0000${this.mode}\u0000${this.bash.getSandboxMode()}\u0000${this.planContext ?? ""}\u0000${this.memorySnapshot ?? ""}`;
    if (this.statsCache?.key !== key) {
      const system = buildSystemPrompt(
        this.bash.getCwd(),
        this.mode,
        this.bash.getSandboxMode(),
        this.planContext,
        undefined,
        this.bash.getSandboxSettings(),
        this.previousRecap,
        "",
        this.projectMemory(),
      );
      this.statsCache = {
        key,
        systemTokens: Math.ceil(system.length / 4),
        messages: null,
        length: -1,
        last: null,
        messageTokens: 0,
      };
    }
    const cache = this.statsCache;
    const last = this.messages.at(-1) ?? null;
    if (cache.messages !== this.messages || cache.length !== this.messages.length || cache.last !== last) {
      cache.messageTokens = estimateConversationTokens("", this.messages);
      cache.messages = this.messages;
      cache.length = this.messages.length;
      cache.last = last;
    }
    const usedTokens = Math.min(
      contextWindow,
      cache.systemTokens + cache.messageTokens + Math.ceil(inFlightText.length / 4),
    );
    const remainingTokens = Math.max(0, contextWindow - usedTokens);

    return {
      contextWindow,
      usedTokens,
      remainingTokens,
      ratioUsed: usedTokens / contextWindow,
      ratioRemaining: remainingTokens / contextWindow,
      cacheHitRatio: this.lastPromptCache ? this.lastPromptCache.cachedTokens / this.lastPromptCache.inputTokens : null,
    };
  }

  async generateTitle(userMessage: string): Promise<string> {
    const provider = this.provider;
    if (!provider) {
      return "New session";
    }

    const generated = await genTitle(provider, userMessage, this.providerId);
    this.recordUsage(generated.usage, "title", generated.modelId);
    if (this.sessionStore && this.session && !this.session.title && generated.title) {
      this.sessionStore.setTitle(this.session.id, generated.title);
      this.session = this.sessionStore.getRequiredSession(this.session.id);
    }
    return generated.title;
  }

  getSessionRecap(): string | null {
    return this.recapsEnabled ? this.session?.recap?.text || null : null;
  }

  getRecapsEnabled(): boolean {
    return this.recapsEnabled;
  }

  setRecapsEnabled(enabled: boolean): void {
    this.recapsEnabled = enabled;
  }

  async askSideQuestion(question: string, signal?: AbortSignal): Promise<SideQuestionResult> {
    if (!this.provider) {
      return { response: "No API key configured." };
    }

    const contextParts: string[] = [];
    let charBudget = 2000;
    for (let i = this.messages.length - 1; i >= 0 && charBudget > 0; i--) {
      const msg = this.messages[i];
      if (msg.role !== "user" && msg.role !== "assistant") continue;
      const text =
        typeof msg.content === "string"
          ? msg.content
          : Array.isArray(msg.content)
            ? msg.content
                .filter((p: { type: string }) => p.type === "text")
                .map((p: { type: string; text?: string }) => p.text ?? "")
                .join("")
            : "";
      if (!text) continue;
      const snippet = text.length > 400 ? `${text.slice(0, 400)}…` : text;
      contextParts.unshift(`[${msg.role}]: ${snippet}`);
      charBudget -= snippet.length;
    }
    const conversationContext = contextParts.join("\n\n");

    const result = await runSideQuestion(question, this.provider, this.modelId, conversationContext, signal);
    this.recordUsage(result.usage, "other");
    return result;
  }

  abort(): void {
    this.abortController?.abort();
    this.emitSubagentStatus(null);
  }

  /**
   * `recapTimeoutMs` caps how long to wait for a recap still being written;
   * by default cleanup waits for it so headless runs never lose one.
   */
  async cleanup(options: { recapTimeoutMs?: number } = {}): Promise<void> {
    await this.waitForPendingRecap(options.recapTimeoutMs);
    await Promise.allSettled([
      this.bash.cleanup(),
      shutdownWorkspaceLspManager(this.bash.getCwd()),
      this.mcpPool.closeAll(),
    ]);
  }

  respondToToolApproval(approvalId: string, approved: boolean): void {
    const toolApprovalResponse: ModelMessage = {
      role: "tool",
      content: [
        {
          type: "tool-approval-response" as const,
          approvalId,
          approved,
        },
      ],
    };
    this.messages.push(toolApprovalResponse);
    this.messageSeqs.push(null);
  }

  clearHistory(): void {
    this.startNewSession();
  }

  startNewSession(): SessionSnapshot | null {
    if (this.sessionStartHookFired) {
      const endInput: SessionEndHookInput = {
        hook_event_name: "SessionEnd",
        session_id: this.session?.id,
        cwd: this.bash.getCwd(),
      };
      this.fireHook(endInput).catch(() => {});
      this.sessionStartHookFired = false;
    }

    if (!this.persistSession) {
      this.messages = [];
      this.readTracker.clear();
      this.memorySnapshot = undefined;
      this.messageSeqs = [];
      return null;
    }

    this.sessionStore = new SessionStore(this.bash.getCwd());
    this.workspace = this.sessionStore.getWorkspace();
    this.session = this.sessionStore.createSession(this.modelId, this.mode, this.bash.getCwd());
    this.messages = [];
    this.readTracker.clear();
    this.memorySnapshot = undefined;
    this.messageSeqs = [];
    return this.getSessionSnapshot();
  }

  getSessionInfo(): SessionInfo | null {
    return this.session;
  }

  getSessionId(): string | null {
    return this.session?.id || null;
  }

  getSessionTitle(): string | null {
    return this.session?.title || null;
  }

  getChatEntries(): ChatEntry[] {
    if (!this.session) return [];
    return buildChatEntries(this.session.id);
  }

  getSessionSnapshot(): SessionSnapshot | null {
    if (!this.session || !this.workspace) return null;
    return {
      workspace: this.workspace,
      session: this.session,
      messages: loadTranscript(this.session.id),
      entries: buildChatEntries(this.session.id),
      totalTokens: getSessionTotalTokens(this.session.id),
    };
  }

  /** Called with the session's recap each time a background recap refresh finishes. */
  onRecapUpdated(listener: (recap: string | null) => void): () => void {
    this.recapListeners.add(listener);
    return () => {
      this.recapListeners.delete(listener);
    };
  }

  /** Resolves once any background recap refresh has finished, or after `timeoutMs`. */
  async waitForPendingRecap(timeoutMs?: number): Promise<void> {
    const pending = this.pendingRecap;
    if (!pending) return;
    if (timeoutMs === undefined) {
      await pending;
      return;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([pending, new Promise<void>((resolve) => (timer = setTimeout(resolve, timeoutMs)))]);
    clearTimeout(timer);
  }

  /**
   * Refresh the recap without holding up the turn: the recap is a second model
   * call (up to 8 s), and awaiting it kept the UI "processing" after the reply
   * had already finished. Refreshes run one after another, never in parallel.
   */
  private startRecapRefresh(): void {
    const run = (this.pendingRecap ?? Promise.resolve())
      .then(() => this.refreshSessionRecap())
      .catch(() => {})
      .finally(() => {
        if (this.pendingRecap === run) this.pendingRecap = null;
        const recap = this.getSessionRecap();
        for (const listener of this.recapListeners) listener(recap);
      });
    this.pendingRecap = run;
  }

  onSubagentStatus(listener: (status: SubagentStatus | null) => void): () => void {
    this.subagentStatusListeners.add(listener);
    return () => {
      this.subagentStatusListeners.delete(listener);
    };
  }

  private emitSubagentStatus(status: SubagentStatus | null): void {
    for (const listener of this.subagentStatusListeners) {
      listener(status);
    }
  }

  private discardAbortedTurn(userMessage: ModelMessage): void {
    const idx = this.messages.lastIndexOf(userMessage);
    if (idx >= 0) {
      this.messages.splice(idx, 1);
      this.messageSeqs.splice(idx, 1);
    }
  }

  private async refreshSessionRecap(signal?: AbortSignal): Promise<void> {
    if (!this.recapsEnabled || !this.provider || !this.sessionStore || !this.session) {
      return;
    }

    try {
      const prompt = this.buildRecapPrompt();
      if (!prompt) {
        return;
      }

      const generated = await genRecap(this.provider, prompt, withAbortTimeout(signal, 8_000), this.providerId);
      this.recordUsage(generated.usage, "recap", generated.modelId);
      if (!generated.recap) {
        return;
      }

      this.sessionStore.setRecap(this.session.id, {
        text: generated.recap,
        model: generated.modelId,
        updatedAt: new Date(),
      });
      this.session = this.sessionStore.getRequiredSession(this.session.id);
      upsertMemoryEntry(this.bash.getCwd(), this.session.id, generated.recap);
    } catch {
      // Recaps are best-effort and should never make the completed turn fail.
    }
  }

  private buildRecapPrompt(): string | null {
    if (!this.session) {
      return null;
    }

    const transcript = formatEntriesForRecap(buildChatEntries(this.session.id), 5_000);
    if (!transcript) {
      return null;
    }

    const sections = [
      "Refresh the saved recap for this coding session using the latest transcript.",
      this.session.recap?.text
        ? `Existing recap:\n${truncate(this.session.recap.text, 1_200)}`
        : "Existing recap:\n(none)",
      `Session transcript:\n${transcript}`,
    ];
    return sections.join("\n\n");
  }

  private recordUsage(
    usage?: { totalTokens?: number; inputTokens?: number; outputTokens?: number },
    source: UsageSource = "message",
    model = this.modelId,
  ): void {
    if (!usage) return;
    if (this.session) {
      recordUsageEvent(this.session.id, source, model, usage);
    }
  }

  /**
   * Cheap probe for the UI poller: false means no delegation has ever run in
   * this project, so the poller can skip the full read-and-parse pass.
   */
  async hasBackgroundDelegations(): Promise<boolean> {
    return this.delegations.hasDelegationDir();
  }

  async consumeBackgroundNotifications(): Promise<string[]> {
    try {
      const notifications = await this.delegations.consumeNotifications();
      for (const notification of notifications) {
        this.messages.push({ role: "system", content: notification.message });
        let seq: number | null = null;
        if (this.session) {
          seq = appendSystemMessage(this.session.id, notification.message);
        }
        this.messageSeqs.push(seq);

        const notifInput: NotificationHookInput = {
          hook_event_name: "Notification",
          message: notification.message,
          session_id: this.session?.id,
          cwd: this.bash.getCwd(),
        };
        this.fireHook(notifInput).catch(() => {});
      }
      return notifications.map((notification) => notification.message);
    } catch {
      return [];
    }
  }

  private getBatchClientOptions(signal?: AbortSignal): BatchClientOptions {
    if (!this.apiKey) {
      throw new Error("API key required. Add an API key to continue.");
    }

    return {
      apiKey: this.apiKey,
      baseURL: this.baseURL ?? undefined,
      signal,
    };
  }

  private async executeBatchToolCall(
    tools: ToolSet,
    toolCall: ToolCall,
    messages: ModelMessage[],
    signal?: AbortSignal,
  ): Promise<{ input: unknown; result: ToolResult }> {
    const tool = tools[toolCall.function.name];
    if (!tool || tool.type === "provider" || typeof tool.execute !== "function") {
      return {
        input: parseToolArgumentsOrRaw(toolCall.function.arguments),
        result: {
          success: false,
          output: `Tool "${toolCall.function.name}" is unavailable in batch mode.`,
        },
      };
    }

    let parsedInput: unknown;
    try {
      parsedInput = toolCall.function.arguments.trim() ? JSON.parse(toolCall.function.arguments) : {};
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        input: toolCall.function.arguments,
        result: {
          success: false,
          output: `Tool "${toolCall.function.name}" received invalid JSON arguments: ${message}`,
        },
      };
    }

    try {
      const output = await tool.execute(parsedInput as never, {
        toolCallId: toolCall.id,
        messages,
        abortSignal: signal,
      });
      return {
        input: parsedInput,
        result: toToolResult(output),
      };
    } catch (error) {
      if (signal?.aborted) {
        throw error;
      }
      const message = error instanceof Error ? error.message : String(error);
      return {
        input: parsedInput,
        result: {
          success: false,
          output: `Tool "${toolCall.function.name}" failed: ${message}`,
        },
      };
    }
  }

  private async runTaskRequestBatch(args: {
    request: TaskRequest;
    childMessages: ModelMessage[];
    childSystem: string;
    childRuntime: ReturnType<typeof resolveModelRuntime>;
    childTools: ToolSet;
    maxSteps: number;
    initialDetail: string;
    onActivity?: (detail: string) => void;
    signal?: AbortSignal;
  }): Promise<ToolResult> {
    const {
      request,
      childMessages,
      childSystem,
      childRuntime,
      childTools,
      maxSteps,
      initialDetail,
      onActivity,
      signal,
    } = args;

    if (childRuntime.modelInfo?.responsesOnly) {
      throw new Error("Batch mode currently supports chat-completions models only.");
    }

    const batchTools =
      childRuntime.modelInfo?.supportsClientTools === false ? [] : await toolSetToBatchTools(childTools);
    const batch = await createBatch({
      ...this.getBatchClientOptions(signal),
      name: buildBatchName(`task-${request.agent}`, request.description),
    });

    const turnMessages: ModelMessage[] = [];
    const totalUsage: ProcessMessageUsage = {};
    let assistantText = "";
    let lastActivity = initialDetail;

    for (let round = 0; round < maxSteps; round++) {
      const batchRequestId = `task-${Date.now()}-${round + 1}`;
      await addBatchRequests({
        ...this.getBatchClientOptions(signal),
        batchId: batch.batch_id,
        batchRequests: [
          {
            batch_request_id: batchRequestId,
            batch_request: {
              chat_get_completion: buildBatchChatCompletionRequest({
                modelId: childRuntime.modelId,
                system: childSystem,
                messages: [...childMessages, ...turnMessages],
                temperature: request.agent === "explore" ? 0.2 : 0.5,
                maxOutputTokens:
                  childRuntime.modelInfo?.supportsMaxOutputTokens === false
                    ? undefined
                    : Math.min(this.maxTokens, 8_192),
                reasoningEffort: childRuntime.providerOptions?.xai.reasoningEffort,
                tools: batchTools,
              }),
            },
          },
        ],
      });

      const result = await pollBatchRequestResult({
        ...this.getBatchClientOptions(signal),
        batchId: batch.batch_id,
        batchRequestId,
      });
      const response = getBatchChatCompletion(result);
      accumulateUsage(totalUsage, getBatchUsage(response));

      const choice = response.choices[0];
      if (!choice) {
        throw new Error("Batch response did not contain any choices.");
      }
      const content = choice?.message.content ?? "";
      if (content) {
        assistantText += content;
      }

      const requestMessages = [...childMessages, ...turnMessages];
      const toolCalls = (choice?.message.tool_calls ?? []).map(toLocalToolCall);
      const assistantMessage = buildAssistantBatchMessage(content, toolCalls);
      if (assistantMessage) {
        turnMessages.push(assistantMessage);
      }

      if (toolCalls.length === 0) {
        if (hasUsage(totalUsage)) {
          this.recordUsage(totalUsage, "task", childRuntime.modelId);
        }
        const output = assistantText.trim() || `Task completed. Last action: ${lastActivity}`;
        return {
          success: true,
          output,
          task: {
            agent: request.agent,
            description: request.description,
            summary: firstLine(output),
            activity: lastActivity,
          },
        };
      }

      const toolParts: ExecutedBatchTool[] = [];
      for (const toolCall of toolCalls) {
        const nextActivity = formatSubagentActivity(
          toolCall.function.name,
          parseToolArgumentsOrRaw(toolCall.function.arguments),
        );
        lastActivity = nextActivity;
        onActivity?.(nextActivity);

        const executed = await this.executeBatchToolCall(childTools, toolCall, requestMessages, signal);
        toolParts.push({
          toolCall,
          input: executed.input,
          toolResult: executed.result,
        });
      }

      const toolMessage = buildToolBatchMessage(toolParts);
      if (toolMessage) {
        turnMessages.push(toolMessage);
      }
    }

    if (hasUsage(totalUsage)) {
      this.recordUsage(totalUsage, "task", childRuntime.modelId);
    }
    const output = assistantText.trim() || `Task stopped after ${maxSteps} batch rounds. Last action: ${lastActivity}`;
    return {
      success: false,
      output,
      task: {
        agent: request.agent,
        description: request.description,
        summary: output,
        activity: lastActivity,
      },
    };
  }

  async runTaskRequest(
    request: TaskRequest,
    onActivity?: (detail: string) => void,
    abortSignal?: AbortSignal,
  ): Promise<ToolResult> {
    const provider = this.requireProvider();
    const signal = abortSignal;
    const agentKey = String(request.agent);
    const isExplore = agentKey === "explore";
    const isGeneral = agentKey === "general";
    const isVision = agentKey === "vision";
    const isVerify = agentKey === "verify";
    const isVerifyDetect = agentKey === "verify-detect";
    const isVerifyManifest = agentKey === "verify-manifest";
    const isComputer = agentKey === "computer";
    const subagents = loadValidSubAgents();
    const custom =
      !isExplore && !isGeneral && !isVision && !isVerify && !isVerifyDetect && !isVerifyManifest && !isComputer
        ? findCustomSubagent(agentKey, subagents)
        : undefined;

    if (
      !isExplore &&
      !isGeneral &&
      !isVision &&
      !isVerify &&
      !isVerifyDetect &&
      !isVerifyManifest &&
      !isComputer &&
      !custom
    ) {
      const message = `Unknown sub-agent "${agentKey}". Use general, explore, vision, verify, verify-detect, verify-manifest, computer, or a configured name from ~/.cortex/cli/user-settings.json.`;
      return {
        success: false,
        output: message,
        task: {
          agent: agentKey,
          description: request.description,
          summary: message,
        },
      };
    }

    const childMode: AgentMode = isExplore || isVerifyDetect ? "ask" : "agent";
    const verifySandboxOverrides: SandboxSettings = isVerify
      ? { allowNet: true, allowedHosts: undefined, allowEphemeralInstall: true, hostBrowserCommandsOnHost: true }
      : {};
    let verifyPreparedSettings: SandboxSettings | null = null;
    let verifyPreparedRecipe: VerifyRecipe | null = null;
    if (isVerify) {
      const prepared = await prepareVerifySandbox(
        this.bash.getCwd(),
        { ...this.bash.getSandboxSettings(), ...verifySandboxOverrides },
        undefined,
        onActivity,
      );
      verifyPreparedSettings = prepared.sandboxSettings;
      verifyPreparedRecipe = prepared.profile.recipe;
    }
    const childBash = new BashTool(this.bash.getCwd(), {
      sandboxMode: isVerify ? "shuru" : this.bash.getSandboxMode(),
      sandboxSettings: isVerify
        ? (verifyPreparedSettings ?? { ...this.bash.getSandboxSettings(), ...verifySandboxOverrides })
        : this.bash.getSandboxSettings(),
    });
    const childBaseTools = createTools(childBash, provider, childMode, {
      providerId: this.providerId,
      askUser: this.askUser ?? undefined,
    });
    const initialDetail = isExplore
      ? "Scanning the codebase"
      : isVerifyDetect
        ? "Detecting verification recipe"
        : isVerifyManifest
          ? "Creating verification manifest"
          : isVerify
            ? "Preparing verification pass"
            : isComputer
              ? "Preparing computer control pass"
              : "Planning delegated work";
    let assistantText = "";
    let lastActivity = initialDetail;
    let childTools: ToolSet = childBaseTools;
    let closeMcp: (() => Promise<void>) | undefined;
    const onXai = this.providerId === "xai";
    const childModelId = normalizeModelId(pickSubagentModel(agentKey, this.providerId, this.modelId, custom?.model));
    if (isVision && !onXai && modelSupportsVision(childModelId) === false) {
      return {
        success: false,
        output: `The vision sub-agent needs a model that accepts images, and ${childModelId} does not. Pick a vision model with /models and try again.`,
        task: {
          agent: agentKey,
          description: request.description,
          summary: "Vision sub-agent could not start because the chosen model does not accept images.",
        },
      };
    }
    const childRuntime =
      isVision && onXai
        ? { ...resolveModelRuntime(provider, childModelId), model: provider.responses(childModelId) }
        : resolveModelRuntime(provider, childModelId);
    if (isComputer && childRuntime.modelInfo?.supportsClientTools === false) {
      return {
        success: false,
        output:
          "Computer sub-agent requires a tool-capable model, but the selected runtime does not support client tools.",
        task: {
          agent: agentKey,
          description: request.description,
          summary: "Computer sub-agent could not start because the chosen model does not support tools.",
        },
      };
    }
    const childSystem = applyModelConstraints(
      buildSubagentPrompt(
        request,
        childBash.getCwd(),
        custom ?? null,
        childBash.getSandboxMode(),
        subagents,
        childBash.getSandboxSettings(),
      ),
      childRuntime.modelId,
    );

    onActivity?.(initialDetail);

    try {
      if (childMode === "agent" && childRuntime.modelInfo?.supportsClientTools !== false) {
        const mcpBundle = await this.buildMcpTools(childRuntime.modelInfo?.contextWindow);
        closeMcp = mcpBundle.close;
        childTools = { ...childBaseTools, ...mcpBundle.tools };
        if (mcpBundle.errors.length > 0) {
          lastActivity = `MCP unavailable: ${mcpBundle.errors.join(" | ")}`;
          onActivity?.(lastActivity);
        }
      }

      const childPrompt =
        isVerify && verifyPreparedRecipe
          ? `${request.prompt}\n\nPrepared verify recipe JSON (use this as the primary execution recipe and keep .cortex/cli/environment.json aligned with it if present):\n${JSON.stringify(verifyPreparedRecipe, null, 2)}`
          : request.prompt;

      const childMessages = isVision
        ? await buildVisionUserMessages(request.prompt, childBash.getCwd(), signal)
        : [{ role: "user" as const, content: childPrompt }];

      if (this.batchApi) {
        return await this.runTaskRequestBatch({
          request,
          childMessages,
          childSystem,
          childRuntime,
          childTools,
          maxSteps: Math.min(this.maxToolRounds, isExplore ? 60 : 120),
          initialDetail,
          onActivity,
          signal,
        });
      }

      const result = streamText({
        model: childRuntime.model,
        system: childSystem,
        messages: childMessages,
        tools: childRuntime.modelInfo?.supportsClientTools === false ? {} : childTools,
        stopWhen: stepCountIs(Math.min(this.maxToolRounds, isExplore ? 60 : 120)),
        // Per-request retries inside the SDK: a transient 429/5xx is retried
        // before any step output exists, so nothing is replayed.
        maxRetries: STREAM_MAX_RETRIES,
        abortSignal: signal,
        temperature: isExplore ? 0.2 : 0.5,
        ...(childRuntime.modelInfo?.supportsMaxOutputTokens === false
          ? {}
          : { maxOutputTokens: Math.min(this.maxTokens, 8_192) }),
        ...(childRuntime.providerOptions ? { providerOptions: childRuntime.providerOptions } : {}),
        onFinish: ({ totalUsage }) => {
          this.recordUsage(totalUsage, "task", childRuntime.modelId);
        },
      });

      for await (const part of result.fullStream) {
        if (signal?.aborted) {
          break;
        }

        if (part.type === "text-delta") {
          assistantText += part.text;
          continue;
        }

        if (part.type === "tool-call") {
          lastActivity = formatSubagentActivity(part.toolName, part.input);
          onActivity?.(lastActivity);
        }
      }

      if (signal?.aborted) {
        return { success: false, output: "[Cancelled]" };
      }

      await result.response;

      const output = assistantText.trim() || `Task completed. Last action: ${lastActivity}`;
      return {
        success: true,
        output,
        task: {
          agent: request.agent,
          description: request.description,
          summary: firstLine(output),
          activity: lastActivity,
        },
      };
    } catch (err: unknown) {
      if (signal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      const output = `Task failed: ${msg}`;
      return {
        success: false,
        output,
        task: {
          agent: request.agent,
          description: request.description,
          summary: output,
          activity: lastActivity,
        },
      };
    } finally {
      await closeMcp?.().catch(() => {});
    }
  }

  private async runTask(request: TaskRequest, abortSignal?: AbortSignal): Promise<ToolResult> {
    const startInput: SubagentStartHookInput = {
      hook_event_name: "SubagentStart",
      agent_type: request.agent,
      description: request.description,
      session_id: this.session?.id,
      cwd: this.bash.getCwd(),
    };
    await this.fireHook(startInput, abortSignal).catch(() => {});

    let result: ToolResult;
    try {
      result = await this.runTaskRequest(
        request,
        (detail) => {
          if (abortSignal?.aborted) return;
          this.emitSubagentStatus({
            agent: request.agent,
            description: request.description,
            detail,
          });
        },
        abortSignal,
      );
    } finally {
      this.emitSubagentStatus(null);
    }

    const stopInput: SubagentStopHookInput = {
      hook_event_name: "SubagentStop",
      agent_type: request.agent,
      description: request.description,
      success: result.success,
      session_id: this.session?.id,
      cwd: this.bash.getCwd(),
    };
    await this.fireHook(stopInput, abortSignal).catch(() => {});

    return result;
  }

  private async runDelegation(request: TaskRequest, abortSignal?: AbortSignal): Promise<ToolResult> {
    const taskCreatedInput: TaskCreatedHookInput = {
      hook_event_name: "TaskCreated",
      agent_type: request.agent,
      description: request.description,
      session_id: this.session?.id,
      cwd: this.bash.getCwd(),
    };
    await this.fireHook(taskCreatedInput, abortSignal).catch(() => {});

    let result: ToolResult;
    try {
      if (abortSignal?.aborted) {
        return { success: false, output: "[Cancelled]" };
      }

      result = await this.delegations.start(request, {
        model: this.modelId,
        sandboxMode: this.bash.getSandboxMode(),
        sandboxSettings: this.bash.getSandboxSettings(),
        maxToolRounds: this.maxToolRounds,
        maxTokens: this.maxTokens,
        batchApi: this.batchApi,
      });
    } catch (err: unknown) {
      if (abortSignal?.aborted) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      result = {
        success: false,
        output: `Delegation failed: ${msg}`,
      };
    }

    const taskCompletedInput: TaskCompletedHookInput = {
      hook_event_name: "TaskCompleted",
      agent_type: request.agent,
      description: request.description,
      success: result.success,
      session_id: this.session?.id,
      cwd: this.bash.getCwd(),
    };
    await this.fireHook(taskCompletedInput, abortSignal).catch(() => {});

    return result;
  }

  private async readDelegation(id: string): Promise<ToolResult> {
    try {
      return {
        success: true,
        output: await this.delegations.read(id),
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        output: `Failed to read delegation: ${msg}`,
      };
    }
  }

  private async listDelegations(): Promise<ToolResult> {
    try {
      const delegations = await this.delegations.list();
      if (delegations.length === 0) {
        return {
          success: true,
          output: "No delegations found for this project.",
        };
      }

      const lines = delegations.map((delegation) => {
        const title = delegation.description || delegation.id;
        return `- \`${delegation.id}\` [${delegation.status}] ${title}\n  ${delegation.summary}`;
      });

      return {
        success: true,
        output: `## Delegations\n\n${lines.join("\n")}`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return {
        success: false,
        output: `Failed to list delegations: ${msg}`,
      };
    }
  }

  private projectMemory(): string | null {
    if (this.memorySnapshot === undefined) this.memorySnapshot = readProjectMemory(this.bash.getCwd());
    return this.memorySnapshot;
  }

  /** What changes per request, sent on the latest user message (withTurnContext). */
  private buildTurnContext(): string {
    const skills = discoverSkills(this.bash.getCwd());
    const active = loadActiveSkillNames(
      undefined,
      skills.map((skill) => skill.name),
    );
    return formatSkillSuggestions(skills, active, lastUserText(this.messages)) ?? "";
  }

  /** The system prompt a chat turn sends (also what compaction measures against). */
  private buildTurnSystemPrompt(): string {
    const base = applyModelConstraints(
      buildSystemPrompt(
        this.bash.getCwd(),
        this.mode,
        this.bash.getSandboxMode(),
        this.planContext,
        loadValidSubAgents(),
        this.bash.getSandboxSettings(),
        this.previousRecap,
        // No per-request ranking here: the system prompt must be identical every
        // turn so the provider can cache it. Ranked skills go in the turn context.
        "",
        this.projectMemory(),
      ),
      this.modelId,
    );
    // Names and deferral state come from the last MCP build. On the very first
    // message there is none yet, so the section is absent and the prompt is
    // exactly what it was before this feature.
    const mcpSection = formatMcpPromptSection(this.mcpNames, this.mcpDeferred);
    return mcpSection ? `${base}\n\n${mcpSection}` : base;
  }

  /**
   * Connect the configured MCP servers in the background, so the first message
   * does not wait for them to start. Errors are reported on the first turn.
   */
  warmMcp(): void {
    if (this.mode !== "agent") return;
    void this.mcpPool.toolSet(loadMcpServers()).catch(() => {});
  }

  /**
   * MCP tools for this step, with deferral above the context budget.
   *
   * Below budget every tool is sent with its parameters, as before. Above it
   * only the tools the model has already loaded are sent, plus a search tool:
   * sending a browser server's 25 full schemas every step is what pushed turns
   * past the window. `loadedMcpTools` is on the instance, so a search result
   * becomes callable on the next message.
   */
  private async buildMcpTools(contextWindow?: number): Promise<{
    tools: ToolSet;
    errors: string[];
    close: () => Promise<void>;
    deferred: boolean;
    names: string[];
  }> {
    // Connections stay open for the session (McpPool); only new or changed
    // servers are started, all at once, so a turn no longer waits on them.
    const bundle = await this.mcpPool.toolSet(loadMcpServers());
    const plan = planMcpTools({
      tools: bundle.tools,
      contextWindow,
      loaded: this.loadedMcpTools,
      query: lastUserText(this.messages),
    });

    this.mcpNames = plan.names;
    this.mcpDeferred = plan.deferred;

    if (!plan.deferred) {
      return {
        tools: capToolOutputs(plan.tools),
        errors: bundle.errors,
        close: async () => {},
        deferred: false,
        names: plan.names,
      };
    }

    const searchTool = tool({
      description: [
        `Load the definition of a connected MCP tool. ${plan.names.length} tools are available but their parameters are not loaded, to keep each request small.`,
        "Pass `select:mcp_<server>__<tool>` for an exact tool, comma-separated for several, or keywords such as `screenshot element`.",
        "The matching tools become callable from your next message; call this before using any MCP tool you have not loaded.",
      ].join(" "),
      inputSchema: z.object({
        query: z.string().describe("select:mcp__server__tool, a comma-separated list, or keywords"),
      }),
      execute: async ({ query }) => {
        const hits = searchMcpTools(bundle.tools, query);
        if (hits.length === 0) {
          return {
            success: false,
            error: `No MCP tool matched "${query}". Try keywords or select:mcp__<server>__<tool>.`,
          };
        }
        for (const hit of hits) this.loadedMcpTools.add(hit.name);
        return {
          success: true,
          output: [
            `Loaded ${hits.length} MCP tool(s). They are callable from your next message:`,
            ...hits.map((hit) => `- ${hit.name}: ${hit.description}`),
          ].join("\n"),
        };
      },
    });

    return {
      tools: capToolOutputs({ ...plan.tools, mcp_tool_search: searchTool }),
      errors: bundle.errors,
      close: async () => {},
      deferred: true,
      names: plan.names,
    };
  }

  /**
   * Compact the conversation now (`/compact`), whatever its size: older
   * messages become a checkpoint summary, recent ones stay word for word.
   */
  async compactNow(signal?: AbortSignal): Promise<{ compacted: boolean; tokensBefore: number; tokensAfter: number }> {
    const provider = this.requireProvider();
    const system = this.buildTurnSystemPrompt();
    const contextWindow = resolveModelRuntime(provider, this.modelId).modelInfo?.contextWindow ?? 128_000;
    const tokensBefore = estimateConversationTokens(system, this.messages);
    const compacted = await this.compactForContext(
      provider,
      system,
      contextWindow,
      signal ?? new AbortController().signal,
      // Asked for explicitly, so keep only the last few exchanges word for word.
      { ...this.getCompactionSettings(), keepRecentTokens: MANUAL_COMPACT_KEEP_TOKENS },
      true,
    );
    return { compacted, tokensBefore, tokensAfter: estimateConversationTokens(system, this.messages) };
  }

  private getCompactionSettings(): CompactionSettings {
    return {
      reserveTokens: Math.max(this.maxTokens, DEFAULT_RESERVE_TOKENS),
      keepRecentTokens: DEFAULT_KEEP_RECENT_TOKENS,
    };
  }

  /**
   * Clear old, re-fetchable tool output before a turn (clearOldToolResults).
   * Earlier reads are gone afterwards, so the read tracker forgets them too.
   */
  private clearOldToolOutput(): void {
    const cleared = clearOldToolResults(this.messages);
    if (!cleared) return;
    this.messages = cleared;
    this.readTracker.clear();
  }

  private async compactForContext(
    provider: LlmProvider,
    system: string,
    contextWindow: number,
    signal: AbortSignal,
    settings = this.getCompactionSettings(),
    force = false,
  ): Promise<boolean> {
    if (!this.session) return false;

    const preparation = prepareCompaction(this.messages, system, settings);
    if (!preparation) return false;
    if (!force && !shouldCompactContext(preparation.tokensBefore, contextWindow, settings)) {
      return false;
    }

    const trigger = force ? "manual" : "auto";
    const preCompactInput: PreCompactHookInput = {
      hook_event_name: "PreCompact",
      trigger,
      session_id: this.session?.id,
      cwd: this.bash.getCwd(),
    };
    await this.fireHook(preCompactInput, signal).catch(() => {});

    const keptSeqs = this.messageSeqs.slice(preparation.firstKeptIndex);
    const firstKeptSeq = keptSeqs.find((seq): seq is number => seq !== null) ?? getNextMessageSequence(this.session.id);
    const summary = await generateCompactionSummary(provider, this.modelId, preparation, undefined, signal);

    appendCompaction(this.session.id, firstKeptSeq, summary, preparation.tokensBefore);
    // Also into MEMORY.md, so a new session (not only a resumed one) picks up from here.
    updateConversationSummary(this.bash.getCwd(), this.session.id, summary);
    this.messages = [createCompactionSummaryMessage(summary), ...preparation.keptMessages];
    this.readTracker.clear();
    this.messageSeqs = [null, ...keptSeqs];

    const postCompactInput: PostCompactHookInput = {
      hook_event_name: "PostCompact",
      trigger,
      session_id: this.session?.id,
      cwd: this.bash.getCwd(),
    };
    await this.fireHook(postCompactInput, signal).catch(() => {});

    return true;
  }

  private async *processMessageBatchTurn(args: {
    userModelMessage: ModelMessage;
    observer?: ProcessMessageObserver;
    provider: LlmProvider;
    subagents: CustomSubagentConfig[];
    system: string;
    runtime: ReturnType<typeof resolveModelRuntime>;
    modelInfo: ReturnType<typeof getModelInfo>;
    signal: AbortSignal;
  }): AsyncGenerator<StreamChunk, void, unknown> {
    const { userModelMessage, observer, provider, subagents, system, runtime, modelInfo, signal } = args;
    let attemptedOverflowRecovery = false;

    while (true) {
      let closeMcp: (() => Promise<void>) | undefined;
      const turnMessages: ModelMessage[] = [];
      const totalUsage: ProcessMessageUsage = {};

      try {
        const settings = attemptedOverflowRecovery
          ? relaxCompactionSettings(this.getCompactionSettings())
          : this.getCompactionSettings();
        if (modelInfo) {
          this.clearOldToolOutput();
          await this.compactForContext(
            provider,
            system,
            modelInfo.contextWindow,
            signal,
            settings,
            attemptedOverflowRecovery,
          );
        }

        if (runtime.modelInfo?.responsesOnly) {
          throw new Error("Batch mode currently supports chat-completions models only.");
        }

        const baseTools = createTools(this.bash, provider, this.mode, {
          runTask: (request, abortSignal) => this.runTask(request, combineAbortSignals(signal, abortSignal)),
          runDelegation: (request, abortSignal) =>
            this.runDelegation(request, combineAbortSignals(signal, abortSignal)),
          readDelegation: (id) => this.readDelegation(id),
          listDelegations: () => this.listDelegations(),
          scheduleManager: this.schedules,
          subagents,
          sendTelegramFile: this.sendTelegramFile ?? undefined,
          sessionId: this.session?.id ?? undefined,
          providerId: this.providerId,
          askUser: this.askUser ?? undefined,
          readTracker: this.readTracker,
        });
        let tools: ToolSet = runtime.modelInfo?.supportsClientTools === false ? {} : baseTools;
        if (this.mode === "agent" && runtime.modelInfo?.supportsClientTools !== false) {
          const mcpBundle = await this.buildMcpTools(runtime.modelInfo?.contextWindow);
          closeMcp = mcpBundle.close;
          tools = { ...baseTools, ...mcpBundle.tools };
          if (mcpBundle.errors.length > 0) {
            yield { type: "content", content: `MCP unavailable: ${mcpBundle.errors.join(" | ")}\n\n` };
          }
        }

        const batchTools = runtime.modelInfo?.supportsClientTools === false ? [] : await toolSetToBatchTools(tools);
        const batch = await createBatch({
          ...this.getBatchClientOptions(signal),
          name: buildBatchName("session", this.getSessionId() || runtime.modelId),
        });

        for (let round = 0; round < this.maxToolRounds; round++) {
          const stepNumber = round + 1;
          notifyObserver(observer?.onStepStart, {
            stepNumber,
            timestamp: Date.now(),
          });

          const batchRequestId = `turn-${Date.now()}-${stepNumber}`;
          await addBatchRequests({
            ...this.getBatchClientOptions(signal),
            batchId: batch.batch_id,
            batchRequests: [
              {
                batch_request_id: batchRequestId,
                batch_request: {
                  chat_get_completion: buildBatchChatCompletionRequest({
                    modelId: runtime.modelId,
                    system,
                    messages: [...this.messages, ...turnMessages],
                    temperature: 0.7,
                    maxOutputTokens: runtime.modelInfo?.supportsMaxOutputTokens === false ? undefined : this.maxTokens,
                    reasoningEffort: runtime.providerOptions?.xai.reasoningEffort,
                    tools: batchTools,
                  }),
                },
              },
            ],
          });

          const result = await pollBatchRequestResult({
            ...this.getBatchClientOptions(signal),
            batchId: batch.batch_id,
            batchRequestId,
          });
          const response = getBatchChatCompletion(result);
          const choice = response.choices[0];
          if (!choice) {
            throw new Error("Batch response did not contain any choices.");
          }

          const usage = getBatchUsage(response);
          accumulateUsage(totalUsage, usage);
          const finishReason = getBatchFinishReason(choice.finish_reason);

          const content = choice.message.content ?? "";
          if (content) {
            yield { type: "content", content };
          }

          const requestMessages = [...this.messages, ...turnMessages];
          const toolCalls = (choice.message.tool_calls ?? []).map(toLocalToolCall);
          const assistantMessage = buildAssistantBatchMessage(content, toolCalls);
          if (assistantMessage) {
            turnMessages.push(assistantMessage);
          }

          if (toolCalls.length === 0) {
            notifyObserver(observer?.onStepFinish, {
              stepNumber,
              timestamp: Date.now(),
              finishReason,
              usage,
            });
            if (hasUsage(totalUsage)) {
              this.recordUsage(totalUsage, "message", runtime.modelId);
            }
            this.appendCompletedTurn(userModelMessage, turnMessages);
            this.startRecapRefresh();
            yield { type: "done" };
            return;
          }

          yield { type: "tool_calls", toolCalls };

          const toolParts: ExecutedBatchTool[] = [];
          for (const toolCall of toolCalls) {
            notifyObserver(observer?.onToolStart, {
              toolCall,
              timestamp: Date.now(),
            });

            const executed = await this.executeBatchToolCall(tools, toolCall, requestMessages, signal);
            notifyObserver(observer?.onToolFinish, {
              toolCall,
              toolResult: executed.result,
              timestamp: Date.now(),
            });
            yield { type: "tool_result", toolCall, toolResult: executed.result };
            toolParts.push({
              toolCall,
              input: executed.input,
              toolResult: executed.result,
            });
          }

          const toolMessage = buildToolBatchMessage(toolParts);
          if (toolMessage) {
            turnMessages.push(toolMessage);
          }
          notifyObserver(observer?.onStepFinish, {
            stepNumber,
            timestamp: Date.now(),
            finishReason,
            usage,
          });
        }

        const message = `Error: Reached max tool rounds (${this.maxToolRounds}) in batch mode.`;
        notifyObserver(observer?.onError, {
          message,
          timestamp: Date.now(),
        });
        if (hasUsage(totalUsage)) {
          this.recordUsage(totalUsage, "message", runtime.modelId);
        }
        this.appendCompletedTurn(userModelMessage, turnMessages);
        yield { type: "error", content: message };
        yield { type: "done" };
        return;
      } catch (err: unknown) {
        if (signal.aborted) {
          this.discardAbortedTurn(userModelMessage);
          yield { type: "content", content: "\n\n[Cancelled]" };
          yield { type: "done" };
          return;
        }

        if (!attemptedOverflowRecovery && turnMessages.length === 0 && modelInfo && isContextLimitError(err)) {
          attemptedOverflowRecovery = true;
          continue;
        }

        const authError = isAuthenticationError(err);
        const friendly = humanizeApiError(err);
        notifyObserver(observer?.onError, {
          message: friendly,
          timestamp: Date.now(),
        });
        if (hasUsage(totalUsage)) {
          this.recordUsage(totalUsage, "message", runtime.modelId);
        }
        this.appendCompletedTurn(userModelMessage, turnMessages);
        yield {
          type: "error",
          content: friendly,
          isAuthError: authError,
        };
        yield { type: "done" };
        return;
      } finally {
        await closeMcp?.().catch(() => {});
      }
    }
  }

  private appendCompletedTurn(userMessage: ModelMessage, newMessages: ModelMessage[]): void {
    if (newMessages.length === 0) return;

    const userIndex = this.messages.lastIndexOf(userMessage);
    if (!this.sessionStore || !this.session) {
      if (userIndex >= 0 && this.messageSeqs[userIndex] == null) {
        this.messageSeqs[userIndex] = null;
      }
      this.messages.push(...newMessages);
      this.messageSeqs.push(...newMessages.map(() => null));
      return;
    }

    const insertedSeqs = appendMessages(this.session.id, [userMessage, ...newMessages]);
    if (userIndex >= 0) {
      this.messageSeqs[userIndex] = insertedSeqs[0] ?? this.messageSeqs[userIndex];
    }
    this.messages.push(...newMessages);
    this.messageSeqs.push(...insertedSeqs.slice(1));
    this.sessionStore.touchSession(this.session.id, this.bash.getCwd());
    this.session = this.sessionStore.getRequiredSession(this.session.id);
  }

  private fireHook(
    input: Parameters<typeof executeEventHooks>[0],
    signal?: AbortSignal,
  ): Promise<Awaited<ReturnType<typeof executeEventHooks>>> {
    return executeEventHooks(input, this.bash.getCwd(), signal);
  }

  async *processMessage(
    userMessage: string,
    observer?: ProcessMessageObserver,
  ): AsyncGenerator<StreamChunk, void, unknown> {
    this.abortController = new AbortController();
    const signal = this.abortController.signal;
    this.emitSubagentStatus(null);

    if (!this.sessionStartHookFired) {
      this.sessionStartHookFired = true;
      const isResume = this.messages.length > 0;
      const sessionStartInput: SessionStartHookInput = {
        hook_event_name: "SessionStart",
        source: isResume ? "resume" : "startup",
        session_id: this.session?.id,
        cwd: this.bash.getCwd(),
      };
      await this.fireHook(sessionStartInput, signal).catch(() => {});
    }

    const promptInput: UserPromptSubmitHookInput = {
      hook_event_name: "UserPromptSubmit",
      user_prompt: userMessage,
      session_id: this.session?.id,
      cwd: this.bash.getCwd(),
    };
    await this.fireHook(promptInput, signal).catch(() => {});

    await this.consumeBackgroundNotifications();
    const userModelMessages = await buildVisionUserMessages(userMessage, this.bash.getCwd(), signal);
    const userModelMessage = userModelMessages[0] ?? ({ role: "user", content: userMessage } satisfies ModelMessage);
    this.messages.push(userModelMessage);
    this.messageSeqs.push(null);

    const provider = this.requireProvider();
    const subagents = loadValidSubAgents();
    const system = this.buildTurnSystemPrompt();
    const runtime = resolveModelRuntime(provider, this.modelId);
    const modelInfo = runtime.modelInfo;
    this.planContext = null;
    let attemptedOverflowRecovery = false;
    // Whole-turn retries. Only spent while nothing has been shown to the user
    // and no step has finished, so a retry can never duplicate output or a tool
    // side effect (see the guards on each retry site).
    let turnRetries = 0;

    if (this.batchApi) {
      try {
        yield* this.processMessageBatchTurn({
          userModelMessage,
          observer,
          provider,
          subagents,
          system,
          runtime,
          modelInfo,
          signal,
        });
      } finally {
        if (this.abortController?.signal === signal) {
          this.abortController = null;
        }
      }
      return;
    }

    try {
      while (true) {
        let assistantText = "";
        let reasoningPreview = "";
        let encryptedReasoningHidden = false;
        let streamOk = false;
        let closeMcp: (() => Promise<void>) | undefined;
        let stepNumber = -1;
        let finishedSteps = 0;
        let overflowInStream = false;
        let retryInStream = false;
        const activeToolCalls: ToolCall[] = [];

        try {
          const settings = attemptedOverflowRecovery
            ? relaxCompactionSettings(this.getCompactionSettings())
            : this.getCompactionSettings();
          if (modelInfo) {
            this.clearOldToolOutput();
            await this.compactForContext(
              provider,
              system,
              modelInfo.contextWindow,
              signal,
              settings,
              attemptedOverflowRecovery,
            );
          }

          const baseTools = createTools(this.bash, provider, this.mode, {
            runTask: (request, abortSignal) => this.runTask(request, combineAbortSignals(signal, abortSignal)),
            runDelegation: (request, abortSignal) =>
              this.runDelegation(request, combineAbortSignals(signal, abortSignal)),
            readDelegation: (id) => this.readDelegation(id),
            listDelegations: () => this.listDelegations(),
            scheduleManager: this.schedules,
            subagents,
            sendTelegramFile: this.sendTelegramFile ?? undefined,
            sessionId: this.session?.id ?? undefined,
            providerId: this.providerId,
            askUser: this.askUser ?? undefined,
            readTracker: this.readTracker,
          });
          let tools: ToolSet = runtime.modelInfo?.supportsClientTools === false ? {} : baseTools;
          if (this.mode === "agent" && runtime.modelInfo?.supportsClientTools !== false) {
            const mcpBundle = await this.buildMcpTools(runtime.modelInfo?.contextWindow);
            closeMcp = mcpBundle.close;
            tools = { ...baseTools, ...mcpBundle.tools };
            if (mcpBundle.errors.length > 0) {
              yield { type: "content", content: `MCP unavailable: ${mcpBundle.errors.join(" | ")}\n\n` };
            }
          }

          const turnMessages = withTurnContext(this.messages, this.buildTurnContext());
          const cached =
            this.providerId === "anthropic"
              ? withAnthropicCacheHints(system, turnMessages, tools)
              : { system, messages: turnMessages, tools };
          const result = streamText({
            model: runtime.model,
            ...("system" in cached ? { system: cached.system } : {}),
            messages: cached.messages,
            tools: cached.tools,
            stopWhen: stepCountIs(this.maxToolRounds),
            // Per-request retries inside the SDK; the whole-turn retry below
            // covers errors that only surface once the stream is open.
            maxRetries: STREAM_MAX_RETRIES,
            abortSignal: signal,
            temperature: 0.7,
            ...(runtime.modelInfo?.supportsMaxOutputTokens === false ? {} : { maxOutputTokens: this.maxTokens }),
            ...(runtime.providerOptions ? { providerOptions: runtime.providerOptions } : {}),
            // Compaction runs once per turn; tool steps inside one turn (say, reading a
            // whole project) can still outgrow the window, so trim old tool output here.
            prepareStep: ({ messages, steps }) => {
              let next = messages;
              if (modelInfo) {
                const fitted = shrinkToolResultsToFit(
                  system,
                  messages,
                  compactionTriggerTokens(modelInfo.contextWindow, settings),
                  settings.keepRecentTokens,
                );
                if (fitted) {
                  // Old results were shortened, so earlier reads are no longer whole.
                  this.readTracker.clear();
                  next = fitted;
                }
              }
              // Keep the task panel honest: nudge the model when it has gone a few
              // steps without updating an unfinished list. Request only, never stored.
              const reminder = todoReminder(loadTodos(this.bash.getCwd()), stepsSinceTodoWrite(steps));
              if (reminder) next = [...next, { role: "user", content: reminder }];
              return next === messages ? undefined : { messages: next };
            },
            experimental_onStepStart: (event: unknown) => {
              stepNumber = getStepNumber(event, stepNumber + 1);
              notifyObserver(observer?.onStepStart, {
                stepNumber,
                timestamp: Date.now(),
              });
            },
            onStepFinish: (event: unknown) => {
              finishedSteps++;
              const currentStep = getStepNumber(event, Math.max(stepNumber, 0));
              stepNumber = Math.max(stepNumber, currentStep);
              notifyObserver(observer?.onStepFinish, {
                stepNumber: currentStep,
                timestamp: Date.now(),
                finishReason: getFinishReason(event),
                usage: getUsage(event),
              });
              this.lastPromptCache =
                promptCacheRead((event as { usage?: unknown } | null)?.usage) ?? this.lastPromptCache;
            },
            onFinish: ({ totalUsage }) => {
              this.recordUsage(totalUsage, "message", runtime.modelId);
            },
          });

          for await (const part of result.fullStream) {
            if (signal.aborted) {
              yield { type: "content", content: "\n\n[Cancelled]" };
              break;
            }

            switch (part.type) {
              case "text-delta":
                assistantText += part.text;
                yield { type: "content", content: part.text };
                break;

              case "reasoning-delta":
                reasoningPreview = `${reasoningPreview}${part.text}`.slice(-256);
                if (containsEncryptedReasoning(reasoningPreview)) {
                  if (!encryptedReasoningHidden) {
                    encryptedReasoningHidden = true;
                    yield { type: "reasoning", content: "[Encrypted reasoning hidden]" };
                  }
                  break;
                }
                yield { type: "reasoning", content: part.text };
                break;

              case "tool-call": {
                const tc = toToolCall(part);
                activeToolCalls.push(tc);
                notifyObserver(observer?.onToolStart, {
                  toolCall: tc,
                  timestamp: Date.now(),
                });
                yield { type: "tool_calls", toolCalls: [tc] };
                break;
              }

              case "tool-result": {
                const tc: ToolCall = {
                  id: part.toolCallId,
                  type: "function",
                  function: { name: part.toolName, arguments: JSON.stringify(part.input ?? {}) },
                };
                const tr = toToolResult(part.output);
                notifyObserver(observer?.onToolFinish, {
                  toolCall: tc,
                  toolResult: tr,
                  timestamp: Date.now(),
                });
                yield { type: "tool_result", toolCall: tc, toolResult: tr };
                break;
              }

              case "tool-approval-request": {
                const approvalPart = part as unknown as {
                  approvalId: string;
                  toolCall: { toolCallId: string; toolName: string; input: unknown };
                };
                const toolCallId = approvalPart.toolCall?.toolCallId ?? "";
                const pendingTc = activeToolCalls.find((tc) => tc.id === toolCallId);
                const tcForChunk = pendingTc ?? {
                  id: toolCallId,
                  type: "function" as const,
                  function: {
                    name: approvalPart.toolCall?.toolName ?? "",
                    arguments: JSON.stringify(approvalPart.toolCall?.input ?? {}),
                  },
                };

                yield {
                  type: "tool_approval_request",
                  approvalId: approvalPart.approvalId,
                  toolCall: tcForChunk,
                };
                break;
              }

              case "error": {
                // The overflow arrives here, not as a throw; result.response then fails
                // with "No output generated", which the throw-path check never matches.
                if (
                  !attemptedOverflowRecovery &&
                  finishedSteps === 0 &&
                  !assistantText.trim() &&
                  modelInfo &&
                  isContextLimitError(part.error)
                ) {
                  overflowInStream = true;
                  break;
                }
                // Nothing has reached the user and no tool has run, so replaying
                // the turn is safe. Anything later is surfaced instead.
                if (
                  canRetryTurn(
                    {
                      aborted: signal.aborted,
                      finishedSteps,
                      toolCalls: activeToolCalls.length,
                      assistantText,
                      attempts: turnRetries,
                    },
                    part.error,
                  )
                ) {
                  const waitMs = retryDelayMs(turnRetries, part.error);
                  turnRetries++;
                  yield { type: "content", content: retryNotice(turnRetries, waitMs) };
                  await retryDelay(waitMs, signal);
                  retryInStream = true;
                  break;
                }
                const authError = isAuthenticationError(part.error);
                const friendly = humanizeApiError(part.error);
                notifyObserver(observer?.onError, {
                  message: friendly,
                  timestamp: Date.now(),
                });
                yield {
                  type: "error",
                  content: friendly,
                  isAuthError: authError,
                };
                break;
              }

              case "abort":
                yield { type: "content", content: "\n\n[Cancelled]" };
                break;
            }
          }

          if (signal.aborted) {
            this.discardAbortedTurn(userModelMessage);
            yield { type: "done" };
            return;
          }

          if (retryInStream) {
            continue;
          }

          if (overflowInStream) {
            attemptedOverflowRecovery = true;
            yield { type: "content", content: "Context window full, compacting the conversation and retrying…\n\n" };
            continue;
          }

          try {
            const response = await result.response;
            if (!signal.aborted) {
              this.appendCompletedTurn(userModelMessage, sanitizeModelMessages(response.messages));
              this.startRecapRefresh();
              streamOk = true;
            }
          } catch (responseError: unknown) {
            if (
              !attemptedOverflowRecovery &&
              !assistantText.trim() &&
              modelInfo &&
              isContextLimitError(responseError)
            ) {
              attemptedOverflowRecovery = true;
              continue;
            }
            if (
              canRetryTurn(
                {
                  aborted: signal.aborted,
                  finishedSteps,
                  toolCalls: activeToolCalls.length,
                  assistantText,
                  attempts: turnRetries,
                },
                responseError,
              )
            ) {
              const waitMs = retryDelayMs(turnRetries, responseError);
              turnRetries++;
              yield { type: "content", content: retryNotice(turnRetries, waitMs) };
              await retryDelay(waitMs, signal);
              continue;
            }
          }

          if (signal.aborted) {
            this.discardAbortedTurn(userModelMessage);
            yield { type: "done" };
            return;
          }

          if (!streamOk && assistantText.trim()) {
            this.appendCompletedTurn(userModelMessage, [{ role: "assistant", content: assistantText }]);
            this.startRecapRefresh();
          }

          const stopInput: StopHookInput = {
            hook_event_name: "Stop",
            session_id: this.session?.id,
            cwd: this.bash.getCwd(),
          };
          await this.fireHook(stopInput, signal).catch(() => {});

          yield { type: "done" };
          return;
        } catch (err: unknown) {
          if (signal.aborted) {
            this.discardAbortedTurn(userModelMessage);
            yield { type: "content", content: "\n\n[Cancelled]" };
            yield { type: "done" };
            return;
          }

          // The stream already decided to retry this failure (notice shown,
          // backoff done, counter spent) and the SDK then rethrew the same
          // error. Start the fresh attempt instead of retrying it twice.
          if (retryInStream) {
            continue;
          }

          if (!attemptedOverflowRecovery && !assistantText.trim() && modelInfo && isContextLimitError(err)) {
            attemptedOverflowRecovery = true;
            continue;
          }

          if (
            canRetryTurn(
              {
                aborted: signal.aborted,
                finishedSteps,
                toolCalls: activeToolCalls.length,
                assistantText,
                attempts: turnRetries,
              },
              err,
            )
          ) {
            const waitMs = retryDelayMs(turnRetries, err);
            turnRetries++;
            yield { type: "content", content: retryNotice(turnRetries, waitMs) };
            await retryDelay(waitMs, signal);
            continue;
          }

          const authError = isAuthenticationError(err);
          const friendly = humanizeApiError(err);
          notifyObserver(observer?.onError, {
            message: friendly,
            timestamp: Date.now(),
          });
          yield {
            type: "error",
            content: friendly,
            isAuthError: authError,
          };
          if (assistantText.trim()) {
            this.appendCompletedTurn(userModelMessage, [{ role: "assistant", content: assistantText }]);
          }

          const stopFailureInput: StopFailureHookInput = {
            hook_event_name: "StopFailure",
            error: friendly,
            session_id: this.session?.id,
            cwd: this.bash.getCwd(),
          };
          await this.fireHook(stopFailureInput, signal).catch(() => {});

          yield { type: "done" };
          return;
        } finally {
          await closeMcp?.().catch(() => {});
        }
      }
    } finally {
      if (this.abortController?.signal === signal) {
        this.abortController = null;
      }
    }
  }

  private requireProvider(): LlmProvider {
    if (!this.provider) {
      throw new Error("API key required. Add an API key to continue.");
    }

    return this.provider;
  }

  async detectVerifyRecipe(settings?: SandboxSettings, abortSignal?: AbortSignal): Promise<VerifyRecipe | null> {
    try {
      const result = await this.runTaskRequest(
        {
          agent: "verify-detect",
          description: "Detect verification recipe",
          prompt: buildVerifyDetectPrompt(this.bash.getCwd(), settings ?? this.bash.getSandboxSettings()),
        },
        undefined,
        abortSignal,
      );
      if (!result.success || !result.output) return null;
      const maybeJson = extractJsonObject(result.output);
      if (!maybeJson) return null;
      return normalizeVerifyRecipe(JSON.parse(maybeJson));
    } catch {
      return null;
    }
  }

  async runVerify(onProgress?: (detail: string) => void, abortSignal?: AbortSignal): Promise<ToolResult> {
    this.abortController = new AbortController();
    const signal = abortSignal ?? this.abortController.signal;
    const userModelMessage: ModelMessage = { role: "user", content: "/verify" };
    this.messages.push(userModelMessage);
    this.messageSeqs.push(null);

    try {
      await this.consumeBackgroundNotifications();
      const result = await runVerifyOrchestration(this, { onProgress, abortSignal: signal });
      const assistantText = result.output || result.error || "Verification completed.";
      this.appendCompletedTurn(userModelMessage, [{ role: "assistant", content: assistantText }]);
      return result;
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      const failureText = signal.aborted ? "Verification aborted." : `Verification failed: ${msg}`;
      this.appendCompletedTurn(userModelMessage, [{ role: "assistant", content: failureText }]);
      return { success: false, output: failureText };
    } finally {
      if (this.abortController?.signal === signal) {
        this.abortController = null;
      }
    }
  }
}

interface ExecutedBatchTool {
  toolCall: ToolCall;
  input: unknown;
  toolResult: ToolResult;
}

type JsonValue = string | number | boolean | null | JsonValue[] | { [key: string]: JsonValue };

function extractJsonObject(text: string): string | null {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  return text.slice(start, end + 1);
}

function buildBatchName(prefix: string, label: string): string {
  const compact =
    label
      .replace(/\s+/g, "-")
      .replace(/[^a-zA-Z0-9._-]+/g, "")
      .slice(0, 48) || "run";
  return `cortex-cli-${prefix}-${compact}`;
}

function buildBatchChatCompletionRequest(args: {
  modelId: string;
  system: string;
  messages: ModelMessage[];
  temperature: number;
  maxOutputTokens?: number;
  reasoningEffort?: BatchChatCompletionRequest["reasoning_effort"];
  tools: BatchFunctionTool[];
}): BatchChatCompletionRequest {
  return {
    model: args.modelId,
    messages: toBatchChatMessages(args.system, args.messages),
    temperature: args.temperature,
    ...(args.maxOutputTokens != null ? { max_completion_tokens: args.maxOutputTokens } : {}),
    ...(args.reasoningEffort ? { reasoning_effort: args.reasoningEffort } : {}),
    ...(args.tools.length > 0 ? { tools: args.tools } : {}),
  };
}

function toBatchChatMessages(system: string, messages: ModelMessage[]): BatchChatMessage[] {
  const batchMessages: BatchChatMessage[] = [{ role: "system", content: system }];

  for (const message of messages) {
    const { role, content } = message;

    switch (role) {
      case "system":
        batchMessages.push({ role: "system", content });
        break;

      case "user": {
        if (typeof content === "string") {
          batchMessages.push({ role: "user", content });
          break;
        }

        if (!Array.isArray(content)) {
          break;
        }

        if (content.length === 1 && content[0]?.type === "text") {
          batchMessages.push({ role: "user", content: content[0].text });
          break;
        }

        const userContent: Array<{ type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }> =
          [];
        for (const part of content) {
          switch (part.type) {
            case "text":
              userContent.push({ type: "text", text: part.text });
              break;

            case "image": {
              const mediaType = part.mediaType === "image/*" || !part.mediaType ? "image/jpeg" : part.mediaType;
              const data =
                part.image instanceof URL
                  ? part.image.toString()
                  : `data:${mediaType};base64,${toBase64DataContent(part.image)}`;
              userContent.push({ type: "image_url", image_url: { url: data } });
              break;
            }

            case "file": {
              if (!part.mediaType.startsWith("image/")) {
                break;
              }
              const mediaType = part.mediaType === "image/*" ? "image/jpeg" : part.mediaType;
              const data =
                part.data instanceof URL
                  ? part.data.toString()
                  : `data:${mediaType};base64,${toBase64DataContent(part.data)}`;
              userContent.push({ type: "image_url", image_url: { url: data } });
              break;
            }
          }
        }
        batchMessages.push({
          role: "user",
          content: userContent,
        });
        break;
      }

      case "assistant": {
        if (typeof content === "string") {
          batchMessages.push({ role: "assistant", content });
          break;
        }

        if (!Array.isArray(content)) {
          break;
        }

        let assistantText = "";
        const toolCalls: BatchToolCall[] = [];
        for (const part of content) {
          if (part.type === "text") {
            assistantText += part.text;
          } else if (part.type === "tool-call") {
            toolCalls.push({
              id: part.toolCallId,
              type: "function",
              function: {
                name: part.toolName,
                arguments: JSON.stringify(part.input),
              },
            });
          }
        }

        if (assistantText || toolCalls.length > 0) {
          batchMessages.push({
            role: "assistant",
            content: assistantText,
            ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
          });
        }
        break;
      }

      case "tool":
        for (const part of content) {
          if (part.type === "tool-approval-response") {
            continue;
          }
          batchMessages.push({
            role: "tool",
            tool_call_id: part.toolCallId,
            content: toolOutputToText(part.output),
          });
        }
        break;
    }
  }

  return batchMessages;
}

function toBase64DataContent(value: string | Uint8Array | ArrayBuffer): string {
  return convertToBase64(value instanceof ArrayBuffer ? new Uint8Array(value) : value);
}

function toolOutputToText(output: {
  type: "text" | "json" | "execution-denied" | "error-text" | "error-json" | "content";
  value?: unknown;
  reason?: string;
}): string {
  switch (output.type) {
    case "text":
    case "error-text":
      return String(output.value ?? "");
    case "execution-denied":
      return output.reason ?? "Tool execution denied.";
    case "json":
    case "error-json":
    case "content":
      return JSON.stringify(output.value ?? null);
  }
}

function getBatchUsage(response: BatchChatCompletionResponse): ProcessMessageUsage {
  const usage = response.usage ?? {};
  const inputTokens = asNumber(usage.input_tokens) ?? asNumber(usage.prompt_tokens);
  const outputTokens = asNumber(usage.output_tokens) ?? asNumber(usage.completion_tokens);
  const totalTokens = asNumber(usage.total_tokens) ?? sumDefined(inputTokens, outputTokens);
  return {
    inputTokens,
    outputTokens,
    totalTokens,
    costUsdTicks: asNumber(usage.cost_in_usd_ticks),
  };
}

function accumulateUsage(target: ProcessMessageUsage, usage: ProcessMessageUsage): void {
  target.inputTokens = (target.inputTokens ?? 0) + (usage.inputTokens ?? 0);
  target.outputTokens = (target.outputTokens ?? 0) + (usage.outputTokens ?? 0);
  target.totalTokens = (target.totalTokens ?? 0) + (usage.totalTokens ?? 0);
  target.costUsdTicks = (target.costUsdTicks ?? 0) + (usage.costUsdTicks ?? 0);
}

function hasUsage(usage: ProcessMessageUsage): boolean {
  return Boolean(
    (usage.inputTokens ?? 0) || (usage.outputTokens ?? 0) || (usage.totalTokens ?? 0) || (usage.costUsdTicks ?? 0),
  );
}

function getBatchFinishReason(finishReason: string | null | undefined): ProcessMessageFinishReason {
  switch (finishReason) {
    case "stop":
    case "length":
    case "content-filter":
    case "tool-calls":
    case "error":
    case "other":
      return finishReason;
    case "tool_calls":
      return "tool-calls";
    default:
      return "other";
  }
}

function toLocalToolCall(toolCall: BatchToolCall): ToolCall {
  return {
    id: toolCall.id,
    type: "function",
    function: {
      name: toolCall.function.name,
      arguments: toolCall.function.arguments,
    },
  };
}

function buildAssistantBatchMessage(content: string, toolCalls: ToolCall[]): ModelMessage | null {
  if (toolCalls.length === 0) {
    return content ? { role: "assistant", content } : null;
  }

  const parts: Array<
    { type: "text"; text: string } | { type: "tool-call"; toolCallId: string; toolName: string; input: unknown }
  > = [];
  if (content) {
    parts.push({ type: "text", text: content });
  }
  for (const toolCall of toolCalls) {
    parts.push({
      type: "tool-call",
      toolCallId: toolCall.id,
      toolName: toolCall.function.name,
      input: parseToolArgumentsOrRaw(toolCall.function.arguments),
    });
  }
  return { role: "assistant", content: parts };
}

function buildToolBatchMessage(toolParts: ExecutedBatchTool[]): ModelMessage | null {
  if (toolParts.length === 0) {
    return null;
  }

  return {
    role: "tool",
    content: toolParts.map((part) => ({
      type: "tool-result" as const,
      toolCallId: part.toolCall.id,
      toolName: part.toolCall.function.name,
      output: part.toolResult.success
        ? ({ type: "json", value: toSerializableValue(part.toolResult) } as const)
        : ({ type: "error-json", value: toSerializableValue(part.toolResult) } as const),
    })),
  };
}

function parseToolArgumentsOrRaw(raw: string): unknown {
  try {
    return raw.trim() ? JSON.parse(raw) : {};
  } catch {
    return raw;
  }
}

function toSerializableValue(value: unknown): JsonValue {
  try {
    return JSON.parse(JSON.stringify(value ?? null)) as JsonValue;
  } catch {
    return String(value);
  }
}

function asNumber(value: unknown): number | undefined {
  return typeof value === "number" ? value : undefined;
}

function sumDefined(left?: number, right?: number): number | undefined {
  if (left == null && right == null) {
    return undefined;
  }
  return (left ?? 0) + (right ?? 0);
}

function toToolCall(part: { toolCallId: string; toolName: string; args?: unknown; input?: unknown }): ToolCall {
  return {
    id: part.toolCallId,
    type: "function",
    function: {
      name: part.toolName,
      arguments: JSON.stringify(part.input ?? part.args ?? {}),
    },
  };
}

function notifyObserver<T>(listener: ((payload: T) => void) | undefined, payload: T): void {
  if (!listener) {
    return;
  }

  try {
    listener(payload);
  } catch {
    // Observer failures should never break generation.
  }
}

function getStepNumber(event: unknown, fallback: number): number {
  if (event && typeof event === "object" && "stepNumber" in event && typeof event.stepNumber === "number") {
    return event.stepNumber;
  }

  return fallback;
}

function getFinishReason(event: unknown): ProcessMessageFinishReason {
  if (event && typeof event === "object" && "finishReason" in event) {
    switch (event.finishReason) {
      case "stop":
      case "length":
      case "content-filter":
      case "tool-calls":
      case "error":
      case "other":
        return event.finishReason;
    }
  }

  return "other";
}

function getUsage(event: unknown): ProcessMessageUsage {
  if (!(event && typeof event === "object" && "usage" in event)) {
    return {};
  }

  const usage = event.usage;
  if (!usage || typeof usage !== "object") {
    return {};
  }

  const u = usage as Record<string, unknown>;
  return {
    inputTokens: typeof u.inputTokens === "number" ? u.inputTokens : undefined,
    outputTokens: typeof u.outputTokens === "number" ? u.outputTokens : undefined,
    totalTokens: typeof u.totalTokens === "number" ? u.totalTokens : undefined,
  };
}

function toToolResult(output: unknown): ToolResult {
  if (output && typeof output === "object" && "success" in output) {
    const r = output as {
      success: boolean;
      output?: string;
      error?: string;
      diff?: ToolResult["diff"];
      plan?: Plan;
      task?: ToolResult["task"];
      delegation?: ToolResult["delegation"];
      backgroundProcess?: ToolResult["backgroundProcess"];
      media?: ToolResult["media"];
      computer?: ToolResult["computer"];
      lspDiagnostics?: ToolResult["lspDiagnostics"];
    };
    return {
      success: r.success,
      output: r.output,
      error: r.error ?? (r.success ? undefined : r.output),
      diff: r.diff,
      plan: r.plan,
      task: r.task,
      delegation: r.delegation,
      backgroundProcess: r.backgroundProcess,
      media: r.media,
      computer: r.computer,
      lspDiagnostics: r.lspDiagnostics,
    };
  }
  return { success: true, output: String(output) };
}

function formatSubagentActivity(toolName: string, args?: unknown): string {
  const parsed = parseToolArgs(args);
  if (toolName === "read_file") return `Read ${parsed.path || "file"}`;
  if (toolName === "lsp") return `LSP ${parsed.operation || "query"} ${parsed.filePath || ""}`.trim();
  if (toolName === "write_file") return `Write ${parsed.path || "file"}`;
  if (toolName === "edit_file") return `Edit ${parsed.path || "file"}`;
  if (toolName === "search_web") return `Web search "${truncate(parsed.query || "", 50)}"`;
  if (toolName === "search_x") return `X search "${truncate(parsed.query || "", 50)}"`;
  if (toolName === "web_fetch") return `Fetch ${truncate(parsed.url || "", 60)}`;
  if (toolName === "generate_image") return `Generate image "${truncate(parsed.prompt || "", 50)}"`;
  if (toolName === "generate_video") return `Generate video "${truncate(parsed.prompt || "", 50)}"`;
  if (toolName === "computer_snapshot") return `Snapshot ${parsed.app || "desktop"}`;
  if (toolName === "computer_screenshot") return "Capture desktop screenshot";
  if (toolName === "computer_click")
    return parsed.ref ? `Click ${parsed.ref}` : `Click at ${parsed.x || "?"},${parsed.y || "?"}`;
  if (toolName === "computer_mouse_move")
    return parsed.ref ? `Hover ${parsed.ref}` : `Move mouse to ${parsed.x || "?"},${parsed.y || "?"}`;
  if (toolName === "computer_type") return `Type into ${parsed.ref || "element"}`;
  if (toolName === "computer_press") return `Press ${parsed.key || "key"}`;
  if (toolName === "computer_scroll") return `Scroll ${parsed.ref || "element"} ${parsed.direction || "down"}`;
  if (toolName === "computer_launch") return `Launch ${parsed.app || "app"}`;
  if (toolName === "computer_list_windows") return `List windows${parsed.app ? ` for ${parsed.app}` : ""}`;
  if (toolName === "computer_focus_window")
    return `Focus window ${parsed.window_id || parsed.title || parsed.app || ""}`.trim();
  if (toolName === "computer_wait") return "Wait for desktop state";
  if (toolName === "computer_get") return `Read ${parsed.property || "text"} from ${parsed.ref || "element"}`;
  if (toolName === "bash") return truncate(parsed.command || "Run command", 70);
  return truncate(`${toolName}`, 70);
}

function parseToolArgs(args: unknown): Record<string, string> {
  if (!args || typeof args !== "object") return {};
  const result: Record<string, string> = {};
  for (const [key, value] of Object.entries(args)) {
    result[key] = typeof value === "string" ? value : JSON.stringify(value);
  }
  return result;
}

function firstLine(text: string): string {
  return text.trim().split("\n").find(Boolean)?.trim() || "Task completed.";
}

function truncate(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max - 1)}…`;
}

function formatEntriesForRecap(entries: ChatEntry[], maxChars: number): string {
  const lines: string[] = [];
  let remaining = maxChars;

  for (let i = entries.length - 1; i >= 0 && remaining > 0; i--) {
    const line = formatRecapEntry(entries[i]!);
    if (!line) {
      continue;
    }

    const bounded = truncate(line, Math.min(remaining, 520));
    if (!bounded.trim()) {
      continue;
    }

    lines.unshift(bounded);
    remaining -= bounded.length + 1;
  }

  return lines.join("\n");
}

function formatRecapEntry(entry: ChatEntry): string | null {
  const content = entry.content.trim();
  if (!content) {
    return null;
  }

  switch (entry.type) {
    case "user":
      return `[User] ${truncate(content, 420)}`;
    case "assistant":
      return `[Assistant] ${truncate(content, 420)}`;
    case "tool_result":
      return `[Tool ${entry.toolResult?.success === false ? "error" : "result"}] ${truncate(content, 260)}`;
    default:
      return null;
  }
}

function withAbortTimeout(signal: AbortSignal | undefined, timeoutMs: number): AbortSignal | undefined {
  if (typeof AbortSignal.timeout !== "function") {
    return signal;
  }
  return combineAbortSignals(signal, AbortSignal.timeout(timeoutMs));
}

function combineAbortSignals(...signals: Array<AbortSignal | undefined>): AbortSignal | undefined {
  const activeSignals = signals.filter((signal): signal is AbortSignal => Boolean(signal));
  if (activeSignals.length === 0) return undefined;
  if (activeSignals.length === 1) return activeSignals[0];

  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any(activeSignals);
  }

  const controller = new AbortController();
  for (const signal of activeSignals) {
    if (signal.aborted) {
      controller.abort();
      break;
    }

    signal.addEventListener("abort", () => controller.abort(), { once: true });
  }

  return controller.signal;
}

/** Tokens of recent conversation `/compact` keeps verbatim (automatic compaction keeps more). */
const MANUAL_COMPACT_KEEP_TOKENS = 4_000;

function isContextLimitError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /(context|token|prompt).*(limit|length|large|window|overflow)|too many tokens|maximum context/i.test(message);
}

function isAuthenticationError(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error);
  return /\b(401|403)\b|unauthori[sz]ed|invalid.*(api[_ ]?key|token|credential)|authentication failed|forbidden|access denied/i.test(
    message,
  );
}

const STATUS_MESSAGES: Record<number, string> = {
  400: "The request was invalid. This may be caused by an unsupported parameter or model.",
  401: "Authentication failed. Your API key may be invalid or expired.",
  403: "Access denied. Your API key does not have permission for this request.",
  404: "The requested model or endpoint was not found. Check your model name and base URL.",
  408: "The request timed out. Please try again.",
  422: "The request could not be processed. Check your message format or parameters.",
  429: "Rate limit exceeded. Please wait a moment and try again.",
  500: "The API server encountered an internal error. Please try again later.",
  502: "The API server is temporarily unavailable. Please try again later.",
  503: "The API service is temporarily overloaded. Please try again later.",
  529: "The API service is overloaded. Please try again later.",
};

function humanizeApiError(error: unknown): string {
  if (APICallError.isInstance(error)) {
    const detail = extractResponseDetail(error.responseBody);
    if (detail) return detail;
    if (error.statusCode && STATUS_MESSAGES[error.statusCode]) {
      return STATUS_MESSAGES[error.statusCode];
    }
  }

  const raw = error instanceof Error ? error.message : String(error);
  return raw.replace(/^AI_\w+Error:\s*/i, "").trim() || raw;
}

function extractResponseDetail(body: string | undefined): string | null {
  if (!body) return null;
  try {
    const parsed = JSON.parse(body);
    const msg = parsed?.error?.message ?? parsed?.message ?? parsed?.detail;
    if (typeof msg === "string" && msg.trim()) return msg.trim();
  } catch {
    /* not JSON */
  }
  return null;
}
