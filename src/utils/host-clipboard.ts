import { spawnSync } from "node:child_process";
import {
  clipboardReadCandidates,
  clipboardWriteCandidates,
  currentContext,
  type PlatformContext,
} from "./platform-bridge";

/**
 * Plain-text clipboard access, through the bridges in platform-bridge.ts.
 *
 * A terminal sends Ctrl+V as a bare ^V keystroke, so the app has to reach the
 * clipboard itself. Two rules keep that from freezing the UI: every call is
 * bounded, and a write reports whether a tool really took the text, so a missing
 * `xclip` no longer shows "Copied" over an empty clipboard.
 */

export interface ClipboardDeps {
  ctx?: PlatformContext;
  /** Injected so tests never touch the real clipboard. */
  run?: (file: string, args: string[], input?: string) => { status: number | null; stdout?: string; stderr?: string };
}

/** A clipboard tool that has not answered by now is not going to. */
const CLIPBOARD_TIMEOUT_MS = 2000;

function defaultRun(
  file: string,
  args: string[],
  input?: string,
): { status: number | null; stdout?: string; stderr?: string } {
  const result = spawnSync(file, args, {
    input,
    encoding: "utf8",
    timeout: CLIPBOARD_TIMEOUT_MS,
  });
  return {
    status: result.status,
    stdout: typeof result.stdout === "string" ? result.stdout : undefined,
    stderr: typeof result.stderr === "string" ? result.stderr : undefined,
  };
}

/** Returns true only when a clipboard tool really took the text. */
export function copyTextToHostClipboard(text: string, deps: ClipboardDeps = {}): boolean {
  const ctx = deps.ctx ?? currentContext();
  const run = deps.run ?? defaultRun;

  for (const write of clipboardWriteCandidates(ctx)) {
    try {
      if (run(write.file, write.args, text).status === 0) return true;
    } catch {
      /* try the next writer */
    }
  }
  return false;
}

/**
 * Returns null when no reader works, so the caller keeps whatever was typed.
 */
export function readTextFromHostClipboard(deps: ClipboardDeps = {}): string | null {
  const ctx = deps.ctx ?? currentContext();
  const run = deps.run ?? defaultRun;

  for (const candidate of clipboardReadCandidates(ctx)) {
    try {
      const result = run(candidate.file, candidate.args);
      if (result.status === 0 && typeof result.stdout === "string") return result.stdout;
    } catch {
      /* try the next reader */
    }
  }
  return null;
}
