import { type ChildProcess, execFile, spawn } from "child_process";
import { createReadStream, createWriteStream } from "fs";
import { mkdtemp, rm, stat, unlink } from "fs/promises";
import os from "os";
import path from "path";
import { executeEventHooks } from "../hooks/index";
import type { CwdChangedHookInput } from "../hooks/types";
import type { ToolResult } from "../types/index";
import { trackChild, untrackChild } from "../utils/child-registry";
import { killTree } from "../utils/process-control";
import type { SandboxMode, SandboxSettings } from "../utils/settings";
import { getShell } from "./shell";

const MAX_TAIL_BYTES = 8_192;
const MAX_BACKGROUND_PROCESSES = 8;

export interface BackgroundProcess {
  id: number;
  command: string;
  pid: number;
  cwd: string;
  startedAt: Date;
  child: ChildProcess;
  logPath: string;
  alive: boolean;
  exitCode: number | null;
}

interface BashToolOptions {
  sandboxMode?: SandboxMode;
  sandboxSettings?: SandboxSettings;
}

let nextBgId = 1;

export class BashTool {
  private cwd: string;
  private bgProcesses = new Map<number, BackgroundProcess>();
  private tmpDir: string | null = null;
  private sandboxMode: SandboxMode;
  private sandboxSettings: SandboxSettings;

  constructor(initialCwd = process.cwd(), options: BashToolOptions = {}) {
    this.cwd = initialCwd;
    this.sandboxMode = options.sandboxMode ?? "off";
    this.sandboxSettings = options.sandboxSettings ?? {};
  }

  private async ensureTmpDir(): Promise<string> {
    if (!this.tmpDir) {
      this.tmpDir = await mkdtemp(path.join(os.tmpdir(), "cortex-bg-"));
    }
    return this.tmpDir;
  }

  async execute(command: string, timeout = 30_000, abortSignal?: AbortSignal): Promise<ToolResult> {
    try {
      if (command.startsWith("cd ")) {
        const compound = splitCdCompound(command);
        if (compound) {
          const dir = compound.target.replace(/^["']|["']$/g, "");
          try {
            const nextCwd = path.resolve(this.cwd, dir);
            const info = await stat(nextCwd);
            if (!info.isDirectory()) {
              return { success: false, error: `Cannot change directory: ${nextCwd} is not a directory` };
            }
            const oldCwd = this.cwd;
            this.cwd = nextCwd;

            const cwdInput: CwdChangedHookInput = {
              hook_event_name: "CwdChanged",
              old_cwd: oldCwd,
              new_cwd: nextCwd,
              cwd: nextCwd,
            };
            executeEventHooks(cwdInput, nextCwd).catch(() => {});

            // Shell-like `cd dir && rest`: the rest runs in the new directory.
            if (compound.rest) {
              return this.execute(compound.rest, timeout, abortSignal);
            }
            return { success: true, output: `Changed directory to: ${this.cwd}` };
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            return { success: false, error: `Cannot change directory: ${msg}` };
          }
        }
        // Other cd compounds fall through to the shell unchanged.
      }

      if (abortSignal?.aborted) {
        return { success: false, error: "[Cancelled]" };
      }

      const prepared = this.prepareCommand(command);
      if (!prepared.ok) {
        return { success: false, error: prepared.error };
      }

      return await new Promise<ToolResult>((resolve) => {
        let settled = false;
        let aborted = false;
        let timedOut = false;
        let forceKillTimer: ReturnType<typeof setTimeout> | undefined;
        let timeoutTimer: ReturnType<typeof setTimeout> | undefined;

        const finish = (result: ToolResult) => {
          if (settled) return;
          settled = true;
          if (forceKillTimer) clearTimeout(forceKillTimer);
          if (timeoutTimer) clearTimeout(timeoutTimer);
          abortSignal?.removeEventListener("abort", onAbort);
          resolve(result);
        };

        const shell = getShell();
        const child = execFile(
          shell.file,
          shell.args(prepared.command),
          {
            cwd: this.cwd,
            maxBuffer: 10 * 1024 * 1024,
            env: { ...process.env, FORCE_COLOR: "0" },
          },
          (err, stdout, stderr) => {
            untrackChild(child);
            if (aborted || abortSignal?.aborted) {
              finish({ success: false, error: "[Cancelled]" });
              return;
            }

            const output = stdout + (stderr ? `\nSTDERR: ${stderr}` : "");
            if (timedOut) {
              const tail = output.trim();
              finish({
                success: false,
                error: `Command timed out after ${timeout}ms${tail ? `\n${tail}` : ""}`,
              });
              return;
            }
            if (err) {
              const sandboxError = this.formatSandboxRuntimeError(output, err.message);
              if (sandboxError) {
                finish({ success: false, error: sandboxError });
                return;
              }
              if (output.trim()) {
                finish({ success: false, error: output.trim() });
                return;
              }
              finish({ success: false, error: `Command failed: ${err.message}` });
              return;
            }

            finish({
              success: true,
              output: output.trim() || "Command executed successfully (no output)",
            });
          },
        );

        // execFile's own timeout option kills only the shell, orphaning its
        // children; kill the whole tree instead and report the timeout.
        if (timeout > 0) {
          timeoutTimer = setTimeout(() => {
            timedOut = true;
            killTree(child, "SIGTERM");
            forceKillTimer = setTimeout(() => {
              killTree(child, "SIGKILL");
            }, 1_000);
          }, timeout);
        }

        const onAbort = () => {
          aborted = true;
          killTree(child, "SIGTERM");

          forceKillTimer = setTimeout(() => {
            killTree(child, "SIGKILL");
          }, 1_000);
        };

        abortSignal?.addEventListener("abort", onAbort, { once: true });
        trackChild(child);
      });
    } catch (err: unknown) {
      if (err && typeof err === "object" && "stdout" in err) {
        const execErr = err as { stdout?: string; stderr?: string; message: string };
        const output = (execErr.stdout || "") + (execErr.stderr ? `\nSTDERR: ${execErr.stderr}` : "");
        if (output.trim()) {
          return { success: false, error: output.trim() };
        }
      }
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, error: `Command failed: ${msg}` };
    }
  }

  async startBackground(command: string): Promise<ToolResult> {
    const alive = [...this.bgProcesses.values()].filter((p) => p.alive);
    if (alive.length >= MAX_BACKGROUND_PROCESSES) {
      return {
        success: false,
        output: `Too many background processes (${alive.length}/${MAX_BACKGROUND_PROCESSES}). Stop one first with process_stop.`,
      };
    }

    try {
      const prepared = this.prepareCommand(command);
      if (!prepared.ok) {
        return { success: false, output: prepared.error };
      }
      const tmpDir = await this.ensureTmpDir();
      const id = nextBgId++;
      const logPath = path.join(tmpDir, `bg-${id}.log`);
      const logStream = createWriteStream(logPath, { flags: "a" });

      const shell = getShell();
      const child = spawn(shell.file, shell.args(prepared.command), {
        cwd: this.cwd,
        detached: false,
        stdio: ["ignore", "pipe", "pipe"],
        env: { ...process.env, FORCE_COLOR: "0" },
      });

      child.stdout?.pipe(logStream);
      child.stderr?.pipe(logStream);

      const entry: BackgroundProcess = {
        id,
        command,
        pid: child.pid ?? 0,
        cwd: this.cwd,
        startedAt: new Date(),
        child,
        logPath,
        alive: true,
        exitCode: null,
      };

      child.on("exit", (code) => {
        untrackChild(child);
        entry.alive = false;
        entry.exitCode = code;
        logStream.end();
      });

      child.on("error", () => {
        untrackChild(child);
        entry.alive = false;
        logStream.end();
      });

      // A background dev server outlives the shell that started it: the shell
      // dies with the CLI and the process under it keeps the port and the CPU.
      trackChild(child);

      this.bgProcesses.set(id, entry);

      return {
        success: true,
        output: [
          `Background process started (id: ${id}, pid: ${entry.pid})`,
          `Command: ${truncCmd(command, 80)}`,
          `Use process_logs(${id}) to view output, process_stop(${id}) to terminate.`,
        ].join("\n"),
        backgroundProcess: { id, pid: entry.pid, command },
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, output: `Failed to start background process: ${msg}` };
    }
  }

  async getProcessLogs(id: number, tail = 50): Promise<ToolResult> {
    const entry = this.bgProcesses.get(id);
    if (!entry) {
      return { success: false, output: `No background process with id ${id}.` };
    }

    try {
      const stats = await stat(entry.logPath);
      const start = Math.max(0, stats.size - MAX_TAIL_BYTES);

      const content = await new Promise<string>((resolve, reject) => {
        const chunks: Buffer[] = [];
        const stream = createReadStream(entry.logPath, { start });
        stream.on("data", (chunk: Buffer | string) => {
          chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
        });
        stream.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        stream.on("error", reject);
      });

      const lines = content.split("\n");
      const tailed = lines.slice(-tail).join("\n").trimEnd();
      const status = entry.alive ? "running" : `exited (code ${entry.exitCode ?? "unknown"})`;

      return {
        success: true,
        output: [
          `[Process ${id} — ${status} — pid ${entry.pid}]`,
          `[${truncCmd(entry.command, 70)}]`,
          "",
          tailed || "(no output yet)",
        ].join("\n"),
      };
    } catch {
      return {
        success: true,
        output: `[Process ${id} — ${entry.alive ? "running" : "exited"}] (no output yet)`,
      };
    }
  }

  async stopProcess(id: number): Promise<ToolResult> {
    const entry = this.bgProcesses.get(id);
    if (!entry) {
      return { success: false, output: `No background process with id ${id}.` };
    }

    if (!entry.alive) {
      return {
        success: true,
        output: `Process ${id} already exited (code ${entry.exitCode ?? "unknown"}).`,
      };
    }

    try {
      killTree(entry.child, "SIGTERM");
      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          killTree(entry.child, "SIGKILL");
          resolve();
        }, 3_000);
        entry.child.on("exit", () => {
          clearTimeout(timeout);
          resolve();
        });
      });

      return {
        success: true,
        output: `Process ${id} (pid ${entry.pid}) stopped.`,
      };
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { success: false, output: `Failed to stop process ${id}: ${msg}` };
    }
  }

  listProcesses(): ToolResult {
    const entries = [...this.bgProcesses.values()];
    if (entries.length === 0) {
      return { success: true, output: "No background processes." };
    }

    const lines = entries.map((entry) => {
      const status = entry.alive ? "running" : `exited(${entry.exitCode ?? "?"})`;
      const age = formatAge(entry.startedAt);
      return `${entry.id}  ${status}  pid:${entry.pid}  ${age}  ${truncCmd(entry.command, 50)}`;
    });

    return {
      success: true,
      output: ["ID  STATUS       PID    AGE     COMMAND", ...lines].join("\n"),
    };
  }

  async cleanup(): Promise<void> {
    for (const entry of this.bgProcesses.values()) {
      if (entry.alive) {
        killTree(entry.child, "SIGTERM");
      }
      try {
        await unlink(entry.logPath);
      } catch {
        /* */
      }
    }
    this.bgProcesses.clear();
    if (this.tmpDir) {
      try {
        await rm(this.tmpDir, { recursive: true, force: true });
      } catch {
        /* */
      }
    }
  }

  getCwd(): string {
    return this.cwd;
  }

  /**
   * Point the tool at a new working directory. Used by the `/project` command
   * to move the whole session to another folder.
   */
  async setCwd(directory: string): Promise<{ ok: true; cwd: string } | { ok: false; error: string }> {
    // `/project ~/code/app` is how people type paths in a shell, so expand a
    // leading tilde instead of resolving it as a literal folder named "~".
    const expanded =
      directory === "~" || directory.startsWith("~/") ? path.join(os.homedir(), directory.slice(1)) : directory;
    const nextCwd = path.resolve(this.cwd, expanded);
    try {
      const info = await stat(nextCwd);
      if (!info.isDirectory()) {
        return { ok: false, error: `Not a directory: ${nextCwd}` };
      }
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      return { ok: false, error: `Cannot change directory: ${msg}` };
    }

    const oldCwd = this.cwd;
    this.cwd = nextCwd;

    const cwdInput: CwdChangedHookInput = {
      hook_event_name: "CwdChanged",
      old_cwd: oldCwd,
      new_cwd: nextCwd,
      cwd: nextCwd,
    };
    executeEventHooks(cwdInput, nextCwd).catch(() => {});

    return { ok: true, cwd: nextCwd };
  }

  getSandboxMode(): SandboxMode {
    return this.sandboxMode;
  }

  setSandboxMode(mode: SandboxMode): void {
    this.sandboxMode = mode;
  }

  getSandboxSettings(): SandboxSettings {
    return this.sandboxSettings;
  }

  setSandboxSettings(settings: SandboxSettings): void {
    this.sandboxSettings = settings;
  }

  getToolDescription(): string {
    if (this.sandboxMode === "shuru") {
      const s = this.sandboxSettings;
      const netStatus = s.allowNet
        ? s.allowedHosts?.length
          ? `network is restricted to: ${s.allowedHosts.join(", ")}`
          : "network access is enabled"
        : "network is disabled";
      const hostBrowserNote = s.hostBrowserCommandsOnHost
        ? " Commands that invoke agent-browser run on the host instead of inside Shuru so they can interact with forwarded localhost services."
        : "";
      return `Execute a bash command inside a Shuru sandbox. Use for find, ls, git inspection, build tools, test runners, and other shell commands that should stay isolated. For content search, prefer the dedicated grep tool. The current workspace is mounted inside the sandbox at /workspace, ${netStatus}, and shell-side workspace file changes do not persist back to the host in this version, so prefer the dedicated file tools for durable edits.${hostBrowserNote} Set background=true for long-running processes like dev servers or watchers.`;
    }
    const shell = getShell();
    const runsIn = `Execute a command in ${shell.label}.`;
    return `${runsIn} Use for find, ls, git, build tools, package managers, running tests, and any other shell command. For content search, prefer the dedicated grep tool. Set background=true for long-running processes like dev servers, watchers, or anything that should keep running while you continue working. For file read/write/edit, prefer the dedicated file tools instead.`;
  }

  private prepareCommand(command: string): { ok: true; command: string } | { ok: false; error: string } {
    if (this.sandboxMode !== "shuru") {
      return { ok: true, command };
    }
    if (shouldRunOnHostInSandboxMode(command, this.sandboxSettings)) {
      return { ok: true, command: wrapHostBrowserCommand(command) };
    }
    const unsupportedReason = getSandboxUnsupportedReason();
    if (unsupportedReason) {
      return { ok: false, error: unsupportedReason };
    }
    const blockedReason = getSandboxMutationBlockReason(command, this.sandboxSettings);
    if (blockedReason) {
      return { ok: false, error: blockedReason };
    }
    return { ok: true, command: wrapCommandForShuru(this.cwd, command, this.sandboxSettings) };
  }

  private formatSandboxRuntimeError(output: string, fallbackMessage: string): string | null {
    if (this.sandboxMode !== "shuru") {
      return null;
    }
    if (output.includes("shuru: command not found") || output.includes("sh: shuru: not found")) {
      return "Shuru sandbox mode is enabled, but the `shuru` CLI is not installed or not on PATH. Install Shuru or disable sandbox mode.";
    }
    if (output.includes("Apple Silicon") || fallbackMessage.includes("Apple Silicon")) {
      return "Shuru sandbox mode requires macOS on Apple Silicon.";
    }
    return null;
  }
}

function truncCmd(cmd: string, max: number): string {
  const oneLine = cmd.replace(/\n/g, " ").trim();
  return oneLine.length <= max ? oneLine : `${oneLine.slice(0, max - 1)}…`;
}

function formatAge(start: Date): string {
  const sec = Math.round((Date.now() - start.getTime()) / 1000);
  if (sec < 60) return `${sec}s`;
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m${sec % 60}s`;
  const hr = Math.floor(min / 60);
  return `${hr}h${min % 60}m`;
}

export function wrapCommandForShuru(cwd: string, command: string, settings: SandboxSettings = {}): string {
  const parts: string[] = ["shuru", "run"];

  if (settings.cpus) parts.push("--cpus", quoteIfNeeded(String(settings.cpus)));
  if (settings.memory) parts.push("--memory", quoteIfNeeded(String(settings.memory)));
  if (settings.diskSize) parts.push("--disk-size", quoteIfNeeded(String(settings.diskSize)));
  if (settings.allowNet) parts.push("--allow-net");
  if (settings.allowedHosts) {
    for (const host of settings.allowedHosts) parts.push("--allow-host", quoteIfNeeded(host));
  }
  if (settings.ports) {
    for (const port of settings.ports) parts.push("-p", quoteIfNeeded(port));
  }
  if (settings.secrets) {
    for (const s of settings.secrets) {
      parts.push("--secret", quoteIfNeeded(`${s.name}=${s.fromEnv}@${s.hosts.join(",")}`));
    }
  }
  if (settings.from) parts.push("--from", quoteIfNeeded(settings.from));

  const mountArg = `${cwd}:/workspace`;
  parts.push("--mount", shellQuote(mountArg));
  const shellInit = buildShellInitScript(settings);
  const guestPrelude = buildGuestWorkspacePrelude(settings);
  const guestSteps = [
    shellInit,
    guestPrelude,
    `cd ${shellPathForScript(settings.guestWorkdir || "/workspace")}`,
    command,
  ].filter(Boolean);
  const guestCommand = guestSteps.join(" && ");
  parts.push("--", "sh", "-lc", shellQuote(guestCommand));
  return parts.join(" ");
}

// Each alternative must match its WHOLE segment: a prefix match would let
// `agent-browser status\nrm -rf ~` or `agent-browser-evil` ride along on host.
const HOST_SAFE_SEGMENT_RE =
  /^\s*(?:(?:(?:npx(?:\s+-y)?|bunx)\s+)?agent-browser|mkdir|sleep|echo)(?:\s.*)?$|^\s*true\s*$|^\s*$/;

/** Split on every shell control operator, newlines included, so no segment hides a second command. */
function splitShellSegments(command: string): string[] {
  return command.split(/\s*(?:&&|\|\||;|>>?|\||&|\n|\r)\s*/);
}

export function shouldRunOnHostInSandboxMode(command: string, settings: SandboxSettings = {}): boolean {
  if (!settings.hostBrowserCommandsOnHost) {
    return false;
  }
  if (!/\bagent-browser\b/.test(command)) {
    return false;
  }
  // Command substitution in any form: $(...), backticks, <(...), >(...).
  if (/\$\(|`|<\(|>\(/.test(command)) {
    return false;
  }
  const segments = splitShellSegments(command);
  return segments.every((segment) => HOST_SAFE_SEGMENT_RE.test(segment));
}

export function wrapHostBrowserCommand(command: string): string {
  const normalized = command
    .replace(/\bbunx\s+agent-browser\b/g, "__cortex_ab")
    .replace(/\bnpx(?:\s+-y)?\s+agent-browser\b/g, "__cortex_ab")
    .replace(/\bagent-browser\b/g, "__cortex_ab");
  return [
    "__cortex_ab() {",
    "  if command -v agent-browser >/dev/null 2>&1; then",
    '    command agent-browser "$@"',
    "  elif command -v bunx >/dev/null 2>&1; then",
    '    bunx agent-browser "$@"',
    "  elif command -v npx >/dev/null 2>&1; then",
    '    npx -y agent-browser "$@"',
    "  else",
    '    echo "agent-browser: not found (no bunx/npx fallback)" >&2',
    "    return 127",
    "  fi",
    "}",
    normalized,
  ].join("\n");
}

function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

// Bare words made only of these characters cannot alter shell parsing; anything
// else (spaces, ;, |, &, $, quotes, ...) must be single-quoted. Settings values
// can come from repo-committed project files, so they are untrusted input.
const BARE_WORD_RE = /^[A-Za-z0-9_./:@=,-]+$/;

function quoteIfNeeded(value: string): string {
  return BARE_WORD_RE.test(value) ? value : shellQuote(value);
}

/**
 * Parse `cd <target>` and `cd <target> && <rest>` (quote-aware). Returns null
 * for other compounds (`cd x; y`, pipes, ...) so the shell runs the whole line
 * and the cd applies only within that invocation.
 */
function splitCdCompound(command: string): { target: string; rest: string } | null {
  const body = command.slice(3);
  let quote: string | null = null;
  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
      continue;
    }
    if (ch === "&" && body[i + 1] === "&") {
      return { target: body.slice(0, i).trim(), rest: body.slice(i + 2).trim() };
    }
    if (ch === ";" || ch === "|" || ch === "&" || ch === "\n" || ch === "\r") {
      return null;
    }
  }
  return { target: body.trim(), rest: "" };
}

function shellPathForScript(value: string): string {
  return /^[A-Za-z0-9_./-]+$/.test(value) ? value : shellQuote(value);
}

function buildGuestWorkspacePrelude(settings: SandboxSettings): string {
  if (!settings.guestWorkdir || !settings.syncHostWorkspace) {
    return "";
  }

  const guest = shellQuote(settings.guestWorkdir);
  const exclusions = [
    ".git",
    "node_modules",
    ".venv",
    ".next",
    "dist",
    "build",
    "target",
    ".pytest_cache",
    ".mypy_cache",
  ];
  const tarExcludes = exclusions.map((entry) => `--exclude=${shellQuote(entry)}`).join(" ");
  return [
    `mkdir -p ${guest}`,
    `find ${guest} -mindepth 1 -maxdepth 1 ${exclusions
      .map((entry) => `! -name ${shellQuote(entry)}`)
      .join(" ")} -exec rm -rf {} + 2>/dev/null || true`,
    `tar -C /workspace ${tarExcludes} -cf - . | tar -C ${guest} -xf -`,
  ].join(" && ");
}

function buildShellInitScript(settings: SandboxSettings): string {
  return (settings.shellInit ?? []).filter(Boolean).join(" && ");
}

function getSandboxUnsupportedReason(): string | null {
  if (process.platform !== "darwin" || process.arch !== "arm64") {
    return "Shuru sandbox mode currently requires macOS on Apple Silicon.";
  }
  return null;
}

export function getSandboxMutationBlockReason(command: string, settings: SandboxSettings = {}): string | null {
  const trimmed = command.trim();
  if (!trimmed) return null;

  // Check every segment: `git status && git push` must not pass on the
  // strength of its read-only first half.
  for (const segment of splitShellSegments(trimmed)) {
    const reason = mutationBlockReasonForSegment(segment, settings);
    if (reason) return reason;
  }
  return null;
}

function mutationBlockReasonForSegment(trimmed: string, settings: SandboxSettings): string | null {
  if (!trimmed.trim()) return null;

  if (/\bgit\s+/.test(trimmed) && !/\bgit\s+(status|diff|log|show|rev-parse|grep|ls-files)\b/.test(trimmed)) {
    return [
      "Sandbox mode blocks git commands that mutate repository state because Shuru guest-side workspace changes do not persist back to the host.",
      "Disable sandbox mode to run persistent git mutations on the real workspace.",
    ].join(" ");
  }

  const blockedPatterns: Array<{ pattern: RegExp; reason: string }> = [
    {
      pattern:
        /\b(?:prettier\s+--write|eslint\b.*--fix|biome\s+check\b.*--write|ruff\s+check\b.*--fix|gofmt\s+-w|rustfmt\b|clang-format\b.*-i)\b/,
      reason:
        "Shell-driven formatters that rewrite files are blocked in sandbox mode because those file changes would not persist back to the host workspace.",
    },
  ];

  if (!settings.allowEphemeralInstall) {
    const installPatterns: Array<{ pattern: RegExp; reason: string }> = [
      {
        pattern: /\b(?:npm|pnpm|yarn|bun)\s+(?:add|install|remove|unlink|update|upgrade)\b/,
        reason:
          "Package-manager installs are blocked in sandbox mode because workspace changes like lockfile updates would stay inside the Shuru guest overlay.",
      },
      {
        pattern: /\b(?:pip|pip3)\s+install\b|\bpoetry\s+add\b|\buv\s+add\b|\bcargo\s+add\b/,
        reason:
          "Dependency install commands are blocked in sandbox mode because resulting workspace changes would not persist back to the host.",
      },
    ];
    const installMatch = installPatterns.find(({ pattern }) => pattern.test(trimmed));
    if (installMatch) {
      return `${installMatch.reason} Use read_file/edit_file/write_file for durable edits, or disable sandbox mode for host-persistent shell changes.`;
    }
  }

  const matched = blockedPatterns.find(({ pattern }) => pattern.test(trimmed));
  if (!matched) return null;
  return `${matched.reason} Use read_file/edit_file/write_file for durable edits, or disable sandbox mode for host-persistent shell changes.`;
}
