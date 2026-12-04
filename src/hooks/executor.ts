import { spawn } from "child_process";
import { getShell, type ShellSpec } from "../tools/shell.js";
import { trackChild, untrackChild } from "../utils/child-registry.js";
import { killTree } from "../utils/process-control.js";
import type { AggregatedHookResult, CommandHook, HookInput, HookOutput, HookResult } from "./types.js";

const DEFAULT_TIMEOUT_MS = 30_000;
const BLOCKING_EXIT_CODE = 2;

/**
 * The command and arguments used to run a hook.
 *
 * Hooks used to hardcode `sh -c`, which does not exist on a Windows machine
 * without Git Bash: the spawn failed, the hook was recorded as a non blocking
 * error, and hook authors saw nothing run and nothing explain it. The shell is
 * now the same one the bash tool uses, so a hook and a command the agent runs
 * behave alike on every platform.
 */
export function buildHookSpawn(command: string, shell: ShellSpec = getShell()): { file: string; args: string[] } {
  return { file: shell.file, args: shell.args(command) };
}

/**
 * Execute a single command hook by spawning a shell process.
 * The hook input is piped as JSON to stdin.
 * stdout is parsed as JSON if it starts with '{'.
 * Exit code semantics: 0 = success, 2 = blocking, other = non-blocking error.
 */
export function execCommandHook(
  hook: CommandHook,
  input: HookInput,
  cwd: string,
  signal?: AbortSignal,
): Promise<HookResult> {
  const timeoutMs = hook.timeout ? hook.timeout * 1000 : DEFAULT_TIMEOUT_MS;
  const jsonInput = JSON.stringify(input);

  return new Promise<HookResult>((resolve) => {
    if (signal?.aborted) {
      resolve({ outcome: "cancelled", exitCode: null, command: hook.command });
      return;
    }

    let stdout = "";
    let stderr = "";
    let settled = false;
    let killTimer: ReturnType<typeof setTimeout> | undefined;

    const finish = (result: HookResult) => {
      if (settled) return;
      settled = true;
      if (killTimer) clearTimeout(killTimer);
      if (timeoutTimer) clearTimeout(timeoutTimer);
      signal?.removeEventListener("abort", onAbort);
      resolve(result);
    };

    const shell = getShell();
    const hookSpawn = buildHookSpawn(hook.command, shell);
    const child = spawn(hookSpawn.file, hookSpawn.args, {
      cwd,
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, CORTEX_HOOK_EVENT: input.hook_event_name },
    });
    // A hook is a shell command, so it can start its own children. On Windows
    // killing the shell left those behind on every timeout and abort.
    trackChild(child);

    child.stdout?.on("data", (chunk: Buffer) => {
      stdout += chunk.toString();
    });
    child.stderr?.on("data", (chunk: Buffer) => {
      stderr += chunk.toString();
    });

    child.on("error", (err) => {
      // Naming the shell is the difference between "it did nothing" and a
      // fixable report, which is the failure this path used to hide.
      finish({
        outcome: "non_blocking_error",
        stderr: `${err.message} (hook shell: ${shell.label})`,
        exitCode: null,
        command: hook.command,
      });
    });

    child.on("close", (code) => {
      untrackChild(child);
      const exitCode = code ?? null;
      const output = parseHookOutput(stdout);

      if (exitCode === BLOCKING_EXIT_CODE) {
        finish({
          outcome: "blocking",
          output,
          stderr: stderr.trim(),
          exitCode,
          command: hook.command,
        });
        return;
      }

      if (exitCode !== null && exitCode !== 0) {
        finish({
          outcome: "non_blocking_error",
          output,
          stderr: stderr.trim(),
          exitCode,
          command: hook.command,
        });
        return;
      }

      finish({
        outcome: "success",
        output,
        stderr: stderr.trim() || undefined,
        exitCode: exitCode ?? 0,
        command: hook.command,
      });
    });

    // A hook can exit before reading stdin, which makes the write fail with
    // EPIPE. That arrives as a stream error event, not a throw, so without a
    // listener it would be an unhandled error that takes the process down.
    child.stdin?.on("error", () => {
      /* the hook stopped reading; the exit code still tells the story */
    });
    try {
      child.stdin?.write(jsonInput);
      child.stdin?.end();
    } catch {
      /* stdin may already be closed */
    }

    const timeoutTimer = setTimeout(() => {
      // killTree walks the whole tree on Windows, where child.kill only ends
      // the shell and leaves the hook's own children running.
      killTree(child, "SIGTERM");
      killTimer = setTimeout(() => {
        killTree(child, "SIGKILL");
      }, 3_000);
      finish({
        outcome: "non_blocking_error",
        stderr: `Hook timed out after ${hook.timeout ?? 30}s`,
        exitCode: null,
        command: hook.command,
      });
    }, timeoutMs);

    const onAbort = () => {
      killTree(child, "SIGTERM");
      finish({ outcome: "cancelled", exitCode: null, command: hook.command });
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/**
 * Execute an array of hook commands in parallel and aggregate results.
 */
export async function executeHooks(
  hooks: CommandHook[],
  input: HookInput,
  cwd: string,
  signal?: AbortSignal,
): Promise<AggregatedHookResult> {
  if (hooks.length === 0) {
    return {
      blocked: false,
      blockingErrors: [],
      preventContinuation: false,
      additionalContexts: [],
      results: [],
    };
  }

  const results = await Promise.all(hooks.map((hook) => execCommandHook(hook, input, cwd, signal)));

  return aggregateResults(results);
}

function aggregateResults(results: HookResult[]): AggregatedHookResult {
  const blockingErrors: Array<{ command: string; stderr: string }> = [];
  const additionalContexts: string[] = [];
  let blocked = false;
  let preventContinuation = false;
  let stopReason: string | undefined;
  let decision: "approve" | "block" | undefined;

  for (const result of results) {
    if (result.outcome === "blocking") {
      blocked = true;
      blockingErrors.push({
        command: result.command,
        // `??` is not enough here: a hook that exits 2 without writing to
        // stderr yields an empty string, and the user then sees a block with
        // no reason attached.
        stderr: result.stderr || "Hook exited with code 2 (blocking) and wrote nothing to stderr",
      });
    }

    if (result.output) {
      if (result.output.continue === false) {
        preventContinuation = true;
        stopReason = result.output.stopReason ?? stopReason;
      }
      if (result.output.decision === "block") {
        blocked = true;
        decision = "block";
      } else if (result.output.decision === "approve" && !blocked) {
        decision = "approve";
      }
      if (result.output.additionalContext) {
        additionalContexts.push(result.output.additionalContext);
      }
    }
  }

  return {
    blocked,
    blockingErrors,
    preventContinuation,
    stopReason,
    additionalContexts,
    decision,
    results,
  };
}

function parseHookOutput(stdout: string): HookOutput | undefined {
  const trimmed = stdout.trim();
  if (!trimmed || !trimmed.startsWith("{")) return undefined;

  try {
    const parsed = JSON.parse(trimmed);
    if (typeof parsed !== "object" || parsed === null) return undefined;

    const output: HookOutput = {};
    if (typeof parsed.continue === "boolean") output.continue = parsed.continue;
    if (typeof parsed.stopReason === "string") output.stopReason = parsed.stopReason;
    if (parsed.decision === "approve" || parsed.decision === "block") output.decision = parsed.decision;
    if (typeof parsed.reason === "string") output.reason = parsed.reason;
    if (typeof parsed.additionalContext === "string") output.additionalContext = parsed.additionalContext;

    return Object.keys(output).length > 0 ? output : undefined;
  } catch {
    return undefined;
  }
}
