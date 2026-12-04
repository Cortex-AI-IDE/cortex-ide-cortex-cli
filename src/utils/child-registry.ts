import type { ChildProcess } from "node:child_process";
import { killPidTreeSync, killTreeSync } from "./process-control";

/**
 * Every long-lived child this process starts, so none of them outlive it.
 *
 * On Windows `child.kill()` terminates the shell only; the `node.exe` or
 * `npx.cmd` grandchild keeps running. Nothing reaps it when the CLI exits, so
 * each session left a few orphaned node processes behind. After a day of use
 * that is dozens of idle processes holding memory and waking the CPU, which is
 * what made Chrome and Start-menu search feel slow on the machines where this
 * was reported. POSIX is less affected because the shell leads a process group
 * that dies with it, but an orphan there is just as real when the parent is
 * killed with SIGKILL.
 *
 * The registry is a safety net, not the primary cleanup: normal shutdown paths
 * still close their own children. It only matters when the process exits
 * without doing that (crash, Ctrl+C during a turn, `process.exit` from a
 * command handler).
 */

const tracked = new Set<ChildProcess>();
/**
 * Pids of children whose handle we do not own, such as an MCP stdio server
 * spawned inside a transport. Tracked separately because all we can do for
 * them is kill the tree by pid.
 */
const trackedPids = new Set<number>();
let handlersInstalled = false;

function installHandlers(): void {
  if (handlersInstalled) return;
  handlersInstalled = true;

  // `exit` is the only hook that runs for `process.exit()` and for a natural
  // end; it must be synchronous, which is why the kill is spawnSync-based.
  process.on("exit", () => {
    killAllTracked();
  });

  // SIGINT/SIGTERM do not run `exit` handlers by default. Re-raise after
  // cleanup so the default behaviour (terminate with the right code) still
  // happens and we do not swallow the signal.
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) {
    process.on(signal, () => {
      killAllTracked();
    });
  }
}

/** Start tracking a child so it is killed if this process dies. */
export function trackChild(child: ChildProcess): void {
  installHandlers();
  tracked.add(child);
  child.once("exit", () => tracked.delete(child));
  child.once("error", () => tracked.delete(child));
}

/** Stop tracking a child that has already been cleaned up deliberately. */
export function untrackChild(child: ChildProcess): void {
  tracked.delete(child);
}

/** Track a pid whose process handle we do not own (an MCP stdio server). */
export function trackPid(pid: number | null | undefined): void {
  if (!pid) return;
  installHandlers();
  trackedPids.add(pid);
}

/** Stop tracking a pid that has already been cleaned up deliberately. */
export function untrackPid(pid: number | null | undefined): void {
  if (!pid) return;
  trackedPids.delete(pid);
}

/** Kill every tracked child tree and forget them. Safe to call repeatedly. */
export function killAllTracked(): void {
  for (const child of tracked) {
    try {
      killTreeSync(child);
    } catch {
      /* already gone */
    }
  }
  tracked.clear();

  for (const pid of trackedPids) {
    try {
      killPidTreeSync(pid);
    } catch {
      /* already gone */
    }
  }
  trackedPids.clear();
}

/** Number of live tracked children, for tests and diagnostics. */
export function trackedChildCount(): number {
  return tracked.size + trackedPids.size;
}
