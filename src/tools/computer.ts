import { execFile } from "child_process";
import { randomUUID } from "crypto";
import { mkdirSync } from "fs";
import { createRequire } from "module";
import { dirname, isAbsolute, join, resolve } from "path";
import type { ComputerToolMetadata, ToolResult } from "../types/index";

// Screenshots are the agent's own checking work: the IDE keeps those in
// <project>/.cortex/shots, and the CLI uses the same place so a project looks
// identical whether it was opened in the IDE or the terminal.
const COMPUTER_ARTIFACT_DIR = ".cortex/shots";
const DEFAULT_SCREENSHOT_NAME = "computer-shot";

export interface ComputerScreenshotInput {
  output_path?: string;
  app?: string;
  window_id?: string;
}

export interface ComputerSnapshotInput {
  app?: string;
  window_id?: string;
  interactive_only?: boolean;
  include_bounds?: boolean;
  compact?: boolean;
  max_depth?: number;
  surface?: "window" | "focused" | "menu" | "menubar" | "sheet" | "popover" | "alert";
}

export interface ComputerClickInput {
  ref?: string;
  x?: number;
  y?: number;
  button?: "left" | "right" | "middle";
  count?: number;
}

export interface ComputerMouseMoveInput {
  ref?: string;
  x?: number;
  y?: number;
  duration_ms?: number;
}

export interface ComputerTypeInput {
  ref: string;
  text: string;
}

export interface ComputerPressInput {
  key: string;
  app?: string;
}

export interface ComputerScrollInput {
  ref: string;
  direction: "up" | "down" | "left" | "right";
  amount?: number;
}

export interface ComputerLaunchInput {
  app: string;
  timeout_ms?: number;
}

export interface ComputerListWindowsInput {
  app?: string;
}

export interface ComputerFocusWindowInput {
  app?: string;
  title?: string;
  window_id?: string;
}

export interface ComputerWaitInput {
  milliseconds?: number;
  element?: string;
  window?: string;
  text?: string;
  timeout_ms?: number;
  app?: string;
  menu?: boolean;
  menu_closed?: boolean;
}

export interface ComputerGetInput {
  ref: string;
  property?: "text" | "value" | "title" | "bounds" | "role" | "states";
}

interface AgentDesktopInvoker {
  command: string;
  prefixArgs: string[];
}

export interface AgentDesktopRunResult {
  success: boolean;
  stdout: string;
  stderr: string;
  error?: string;
}

export type AgentDesktopRunner = (
  args: string[],
  cwd: string,
  abortSignal?: AbortSignal,
) => Promise<AgentDesktopRunResult>;

interface AgentDesktopJson {
  version?: string;
  ok?: boolean;
  command?: string;
  data?: unknown;
  error?: {
    code?: string;
    message?: string;
    suggestion?: string;
  };
}

let cachedInvoker: AgentDesktopInvoker | null = null;

const AGENT_DESKTOP_ENV_ALLOWLIST = [
  "HOME",
  "LANG",
  "LC_ALL",
  "LC_CTYPE",
  "LOGNAME",
  "PATH",
  "SHELL",
  "TERM",
  "TERM_PROGRAM",
  "TERM_PROGRAM_VERSION",
  "TMP",
  "TMPDIR",
  "TEMP",
  "USER",
  "__CF_USER_TEXT_ENCODING",
] as const;

export async function computerScreenshot(
  input: ComputerScreenshotInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const outputPath = buildScreenshotPath(cwd, input.output_path);
  const args = ["screenshot", outputPath];
  if (input.app) args.push("--app", input.app);
  if (input.window_id) args.push("--window-id", input.window_id);

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("screenshot", result, parsed);
  }

  const screenshotPath = outputPath;
  const lines = [`Captured desktop screenshot at ${screenshotPath}.`];
  if (input.app) lines.push(`app: ${input.app}`);
  if (input.window_id) lines.push(`windowId: ${input.window_id}`);

  return {
    success: true,
    output: lines.join("\n"),
    media: [{ kind: "image", path: screenshotPath, mediaType: "image/png" }],
    computer: {
      action: "screenshot",
      path: screenshotPath,
      app: input.app,
      windowId: input.window_id,
      hint: "Use computer_snapshot to inspect accessibility refs before clicking or typing.",
    },
  };
}

export async function computerSnapshot(
  input: ComputerSnapshotInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["snapshot"];
  if (input.app) args.push("--app", input.app);
  if (input.window_id) args.push("--window-id", input.window_id);
  if (input.max_depth !== undefined) args.push("--max-depth", String(input.max_depth));
  if (input.include_bounds) args.push("--include-bounds");
  if (input.interactive_only !== false) args.push("--interactive-only");
  if (input.compact) args.push("--compact");
  if (input.surface) args.push("--surface", input.surface);

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("snapshot", result, parsed);
  }

  const refs = extractRefs(parsed?.data);
  const lines = [
    `Captured desktop snapshot${input.app ? ` for ${input.app}` : ""}.`,
    "Refs remain valid until the next snapshot.",
    refs.length > 0 ? `Refs: ${refs.join(", ")}` : "No refs were returned.",
    parsed ? JSON.stringify(parsed, null, 2) : result.stdout.trim(),
  ];

  return successActionResult(lines.join("\n\n"), {
    action: "snapshot",
    app: input.app,
    windowId: input.window_id,
  });
}

export async function computerClick(
  input: ComputerClickInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  if (input.ref && input.button && input.button !== "left") {
    return {
      success: false,
      output: `computer_click with \`ref\` supports only the left button. Use coordinates for ${input.button} clicks.`,
    };
  }
  if (input.ref && typeof input.count === "number" && (input.count < 1 || input.count > 3)) {
    return {
      success: false,
      output: "computer_click with `ref` supports only single, double, or triple clicks.",
    };
  }

  const args = buildClickArgs(input);
  if (!args) {
    return { success: false, output: "computer_click requires either `ref` or both `x` and `y`." };
  }

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("click", result, parsed);
  }

  if (input.ref) {
    return successActionResult(`Clicked ${input.ref}.`, { action: "click", ref: input.ref });
  }
  return successActionResult(`Clicked at ${input.x},${input.y}.`, { action: "click" });
}

export async function computerMouseMove(
  input: ComputerMouseMoveInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["hover"];
  if (input.ref) {
    args.push(input.ref);
  } else if (typeof input.x === "number" && typeof input.y === "number") {
    args.push("--xy", `${input.x},${input.y}`);
  } else {
    return { success: false, output: "computer_mouse_move requires either `ref` or both `x` and `y`." };
  }
  if (typeof input.duration_ms === "number") {
    args.push("--duration", String(input.duration_ms));
  }

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("mouse move", result, parsed);
  }

  if (input.ref) {
    return successActionResult(`Hovered ${input.ref}.`, { action: "mouse_move", ref: input.ref });
  }
  return successActionResult(`Moved the mouse to ${input.x},${input.y}.`, { action: "mouse_move" });
}

export async function computerType(
  input: ComputerTypeInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["type", input.ref, input.text];
  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("type", result, parsed);
  }

  return successActionResult(`Typed into ${input.ref}.`, { action: "type", ref: input.ref });
}

export async function computerPress(
  input: ComputerPressInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["press", input.key];
  if (input.app) args.push("--app", input.app);
  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("press", result, parsed);
  }

  return successActionResult(`Pressed ${input.key}.`, { action: "press", app: input.app });
}

export async function computerScroll(
  input: ComputerScrollInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["scroll", input.ref, "--direction", input.direction];
  if (typeof input.amount === "number") args.push("--amount", String(input.amount));

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("scroll", result, parsed);
  }

  return successActionResult(`Scrolled ${input.ref} ${input.direction}.`, {
    action: "scroll",
    ref: input.ref,
  });
}

export async function computerLaunch(
  input: ComputerLaunchInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["launch", input.app];
  if (typeof input.timeout_ms === "number") args.push("--timeout", String(input.timeout_ms));

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("launch", result, parsed);
  }

  return successActionResult(`Launched ${input.app}.`, { action: "launch", app: input.app });
}

export async function computerListWindows(
  input: ComputerListWindowsInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["list-windows"];
  if (input.app) args.push("--app", input.app);

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("list windows", result, parsed);
  }

  const output = parsed ? JSON.stringify(parsed, null, 2) : result.stdout.trim();
  return successActionResult(output, { action: "list_windows", app: input.app });
}

export async function computerFocusWindow(
  input: ComputerFocusWindowInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["focus-window"];
  if (input.window_id) {
    args.push("--window-id", input.window_id);
  } else if (input.app) {
    args.push("--app", input.app);
  } else if (input.title) {
    args.push("--title", input.title);
  } else {
    return { success: false, output: "computer_focus_window requires `window_id`, `app`, or `title`." };
  }

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("focus window", result, parsed);
  }

  return successActionResult("Focused window.", {
    action: "focus_window",
    app: input.app,
    windowId: input.window_id,
  });
}

export async function computerWait(
  input: ComputerWaitInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["wait"];
  if (input.element) args.push("--element", input.element);
  if (input.window) args.push("--window", input.window);
  if (input.text) args.push("--text", input.text);
  if (typeof input.timeout_ms === "number") args.push("--timeout", String(input.timeout_ms));
  if (input.menu) args.push("--menu");
  if (input.menu_closed) args.push("--menu-closed");
  if (input.app) args.push("--app", input.app);
  if (typeof input.milliseconds === "number") args.push(String(input.milliseconds));

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("wait", result, parsed);
  }

  return successActionResult("Wait completed.", { action: "wait", app: input.app, ref: input.element });
}

export async function computerGet(
  input: ComputerGetInput,
  cwd: string,
  abortSignal?: AbortSignal,
  runner: AgentDesktopRunner = runAgentDesktop,
): Promise<ToolResult> {
  const args = ["get", input.ref];
  if (input.property) args.push("--property", input.property);

  const result = await runner(args, cwd, abortSignal);
  const parsed = parseAgentDesktopJson(result.stdout);
  if (!result.success || parsed?.ok === false) {
    return failureResult("get", result, parsed);
  }

  const output = parsed ? JSON.stringify(parsed, null, 2) : result.stdout.trim();
  return successActionResult(output, {
    action: "get",
    ref: input.ref,
  });
}

/**
 * Desktop control runs through agent-desktop, which supports macOS only. On
 * other systems the computer tools and sub-agent are not offered at all, so
 * the model neither pays for their descriptions nor tries them and fails.
 */
export function isDesktopControlSupported(platform: NodeJS.Platform = process.platform): boolean {
  return platform === "darwin";
}

export function buildScreenshotPath(cwd: string, outputPath?: string): string {
  const resolved = outputPath
    ? resolveOutputPath(cwd, outputPath)
    : resolve(cwd, COMPUTER_ARTIFACT_DIR, `${DEFAULT_SCREENSHOT_NAME}-${Date.now()}-${randomUUID().slice(0, 8)}.png`);
  mkdirSync(dirname(resolved), { recursive: true });
  return resolved;
}

function buildClickArgs(input: ComputerClickInput): string[] | null {
  if (input.ref) {
    if (input.button && input.button !== "left") {
      return null;
    }
    if ((input.count ?? 1) === 1) return ["click", input.ref];
    if (input.count === 2) return ["double-click", input.ref];
    if (input.count === 3) return ["triple-click", input.ref];
    return null;
  }

  if (typeof input.x === "number" && typeof input.y === "number") {
    const args = ["mouse-click", "--xy", `${input.x},${input.y}`];
    if (input.button) args.push("--button", input.button);
    if (typeof input.count === "number") args.push("--count", String(input.count));
    return args;
  }

  return null;
}

function resolveOutputPath(cwd: string, outputPath: string): string {
  // Desktop automation writes where the caller asks: relative paths resolve
  // against the workspace, absolute paths are an explicit user/model choice
  // (same trust model as the file tools), not a traversal bug.
  const resolved = isAbsolute(outputPath) ? outputPath : resolve(cwd, outputPath);
  mkdirSync(dirname(resolved), { recursive: true });
  return resolved;
}

function extractRefs(data: unknown): string[] {
  if (!data || typeof data !== "object") return [];
  const refs = (data as { refs?: unknown }).refs;
  if (!Array.isArray(refs)) return [];
  return refs.filter((item): item is string => typeof item === "string");
}

function successActionResult(output: string, computer: ComputerToolMetadata): ToolResult {
  return {
    success: true,
    output,
    computer,
  };
}

function failureResult(action: string, result: AgentDesktopRunResult, parsed?: AgentDesktopJson | null): ToolResult {
  return {
    success: false,
    output: `Computer ${action} failed: ${normalizeFailureDetail(result, parsed)}`,
  };
}

function normalizeFailureDetail(result: AgentDesktopRunResult, parsed?: AgentDesktopJson | null): string {
  const structuredMessage = parsed?.error?.message?.trim();
  const structuredSuggestion = parsed?.error?.suggestion?.trim();
  const detail = [structuredMessage, structuredSuggestion, result.error, result.stderr, result.stdout]
    .filter(Boolean)
    .join("\n")
    .trim();

  if (!detail) {
    return "Unknown agent-desktop error.";
  }

  const lower = detail.toLowerCase();
  if (lower.includes("accessibility")) {
    return `${detail}\nEnable Accessibility permission for your terminal app in System Settings > Privacy & Security > Accessibility and try again.`;
  }
  if (lower.includes("native binary not found")) {
    return `${detail}\nIf Bun blocked the install hook, run \`node ./node_modules/agent-desktop/scripts/postinstall.js\` from the repo root.`;
  }
  if (lower.includes("enoent") || lower.includes("command not found") || lower.includes("is not recognized")) {
    // An installed build has no node_modules, so the advice has to name a real
    // fix rather than a path that is not on the user's machine.
    return `${detail}\nThe desktop helper is not installed. Run \`npm i -g agent-desktop\`, or start cortex from a checkout that has it in node_modules.`;
  }
  if (lower.includes("supports macos only") || lower.includes("macos only")) {
    return `${detail}\nagent-desktop currently supports macOS only.`;
  }
  return detail;
}

function parseAgentDesktopJson(stdout: string): AgentDesktopJson | null {
  const trimmed = stdout.trim();
  if (!trimmed) return null;
  try {
    return JSON.parse(trimmed) as AgentDesktopJson;
  } catch {
    return null;
  }
}

/** A hung desktop helper must fail the tool call, not hang it forever. */
const AGENT_DESKTOP_TIMEOUT_MS = 60_000;

export async function runAgentDesktop(
  args: string[],
  cwd: string,
  abortSignal?: AbortSignal,
): Promise<AgentDesktopRunResult> {
  const invoker = resolveAgentDesktopInvoker();
  try {
    return await new Promise<AgentDesktopRunResult>((resolveResult) => {
      let settled = false;
      const child = execFile(
        invoker.command,
        [...invoker.prefixArgs, ...args],
        {
          cwd,
          env: buildAgentDesktopEnv(),
          maxBuffer: 10 * 1024 * 1024,
          timeout: AGENT_DESKTOP_TIMEOUT_MS,
        },
        (error, stdout, stderr) => {
          if (settled) return;
          settled = true;
          abortSignal?.removeEventListener("abort", onAbort);
          if (error) {
            resolveResult({
              success: false,
              stdout: stdout ?? "",
              stderr: stderr ?? "",
              error: error.killed
                ? `agent-desktop timed out after ${AGENT_DESKTOP_TIMEOUT_MS / 1000}s and was stopped.`
                : error.message,
            });
            return;
          }
          resolveResult({
            success: true,
            stdout: stdout ?? "",
            stderr: stderr ?? "",
          });
        },
      );

      const onAbort = () => {
        if (settled) return;
        settled = true;
        try {
          child.kill("SIGTERM");
        } catch {
          // ignore
        }
        resolveResult({
          success: false,
          stdout: "",
          stderr: "",
          error: "[Cancelled]",
        });
      };

      abortSignal?.addEventListener("abort", onAbort, { once: true });
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      success: false,
      stdout: "",
      stderr: "",
      error: message,
    };
  }
}

export function buildAgentDesktopEnv(source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { FORCE_COLOR: "0" };
  for (const key of AGENT_DESKTOP_ENV_ALLOWLIST) {
    const value = source[key];
    if (value) {
      env[key] = value;
    }
  }
  return env;
}

/**
 * Is this executable a JavaScript runtime that can run a .js entry point?
 *
 * A compiled cortex binary is neither node nor bun: `cortex some-script.js`
 * starts the CLI itself instead of running the script. The old resolver always
 * used `process.execPath`, so in an installed build the helper was launched as
 * `cortex agent-desktop.js`, which cannot work.
 */
export function isJavaScriptRuntime(execPath: string): boolean {
  const base = (execPath.split("/").pop() ?? execPath).toLowerCase();
  return base === "node" || base === "nodejs" || base === "bun" || base === "bun-debug";
}

/**
 * Choose the helper command. Uses the checked out copy only when a runtime can
 * actually run it, otherwise the published binary on PATH.
 */
export function resolveAgentDesktopCommand(input: {
  execPath: string;
  packageBinPath: string | null;
}): AgentDesktopInvoker {
  if (input.packageBinPath && isJavaScriptRuntime(input.execPath)) {
    return { command: input.execPath, prefixArgs: [input.packageBinPath] };
  }
  return { command: "agent-desktop", prefixArgs: [] };
}

function resolveAgentDesktopInvoker(): AgentDesktopInvoker {
  if (cachedInvoker) {
    return cachedInvoker;
  }

  let packageBinPath: string | null = null;
  try {
    const require = createRequire(import.meta.url);
    const packagePath = require.resolve("agent-desktop/package.json");
    packageBinPath = join(dirname(packagePath), "bin", "agent-desktop.js");
  } catch {
    packageBinPath = null;
  }

  cachedInvoker = resolveAgentDesktopCommand({ execPath: process.execPath, packageBinPath });
  return cachedInvoker;
}
