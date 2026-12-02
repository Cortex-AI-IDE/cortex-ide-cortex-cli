import type { ChildProcess } from "node:child_process";
import { spawn } from "node:child_process";
import { browserCandidates, currentContext, type Launcher, type PlatformContext } from "./platform-bridge";

/**
 * Open a URL in the human's browser, and say honestly whether it worked.
 *
 * Two lies used to be told here. `spawn()` does not throw when a program is
 * missing, it emits an "error" event, so the old code returned `true` before
 * anything had happened. And on a Linux desktop `xdg-open` usually does start,
 * then exits 4 because no handler is registered, which is just as empty to the
 * user. So a launcher counts only when it either stays alive past a short grace
 * or exits cleanly; a quick non-zero exit means "try the next bridge".
 */

/** How long a launcher may run before we accept that the browser has it. */
const DEFAULT_EXIT_GRACE_MS = 750;

/** The part of ChildProcess this module uses, so a test can stand in for it. */
export interface LauncherHandle {
  once(event: "spawn", listener: () => void): unknown;
  once(event: "error", listener: (error: Error) => void): unknown;
  once(event: "exit", listener: (code: number | null, signal: NodeJS.Signals | null) => void): unknown;
  unref(): void;
}

export interface OpenUrlDeps {
  ctx?: PlatformContext;
  /** Injected so tests never start a real browser. */
  spawnFn?: (candidate: Launcher) => LauncherHandle;
  /** Overridable so tests do not wait for the real grace period. */
  exitGraceMs?: number;
}

function launch(candidate: Launcher): ChildProcess {
  return spawn(candidate.file, candidate.args, { stdio: "ignore", detached: true, windowsHide: true });
}

function tryLaunch(
  candidate: Launcher,
  spawnFn: (candidate: Launcher) => LauncherHandle,
  graceMs: number,
): Promise<boolean> {
  return new Promise((resolve) => {
    let child: LauncherHandle;
    try {
      child = spawnFn(candidate);
    } catch {
      resolve(false);
      return;
    }

    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (opened: boolean) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve(opened);
    };

    // Still running when the grace ends: it handed the URL over and kept
    // going (a browser launching under a wrapper). Exit 0: it did its job.
    // Exit non-zero: it started but opened nothing.
    timer = setTimeout(() => finish(true), graceMs);
    (timer as { unref?: () => void }).unref?.();

    child.once("error", () => finish(false));
    child.once("exit", (code) => finish(code === 0));
    child.once("spawn", () => {
      try {
        child.unref();
      } catch {
        /* already gone; nothing to detach */
      }
    });
  });
}

export async function openUrl(target: string, deps: OpenUrlDeps = {}): Promise<boolean> {
  const ctx = deps.ctx ?? currentContext();
  const spawnFn = deps.spawnFn ?? launch;
  const graceMs = deps.exitGraceMs ?? DEFAULT_EXIT_GRACE_MS;

  for (const candidate of browserCandidates(target, ctx)) {
    if (await tryLaunch(candidate, spawnFn, graceMs)) return true;
  }
  return false;
}
