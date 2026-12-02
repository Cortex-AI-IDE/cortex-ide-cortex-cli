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
 * Two bugs lived here. Under WSL the only candidates were `wl-copy`/`xclip`/
 * `xsel`, none of which a default WSL distribution has, so copying silently
 * did nothing while the UI still said "Copied". And the calls had no timeout,
 * so a `wl-copy` with no compositor behind it left the whole CLI frozen. Both
 * are fixed: the Windows clipboard is reached through `clip.exe`, every call
 * is bounded, and the write reports whether it really happened.
 */

export interface ClipboardDeps {
  ctx?: PlatformContext;
  /** Injected so tests never touch the real clipboard. */
  run?: (file: string, args: string[], input?: string) => { status: number | null; stdout?: string };
}

const CLIPBOARD_TIMEOUT_MS = 2000;

function defaultRun(file: string, args: string[], input?: string): { status: number | null; stdout?: string } {
  const result = spawnSync(file, args, {
    input,
    encoding: "utf8",
    timeout: CLIPBOARD_TIMEOUT_MS,
    windowsHide: true,
  });
  return {
    status: result.status,
    stdout: typeof result.stdout === "string" ? result.stdout : undefined,
  };
}

/** Returns true only when a clipboard tool really took the text. */
export function copyTextToHostClipboard(text: string, deps: ClipboardDeps = {}): boolean {
  const ctx = deps.ctx ?? currentContext();
  const run = deps.run ?? defaultRun;

  for (const candidate of clipboardWriteCandidates(ctx)) {
    try {
      if (run(candidate.file, candidate.args, text).status === 0) return true;
    } catch {
      /* try the next tool */
    }
  }
  return false;
}

/**
 * Returns null when no reader works. Terminals send Ctrl+V as a bare ^V
 * keystroke (only Ctrl+Shift+V / right-click send a bracketed paste), so the
 * app has to fetch the clipboard itself.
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
