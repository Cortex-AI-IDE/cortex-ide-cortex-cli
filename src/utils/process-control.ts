import type { ChildProcess } from "node:child_process";

/**
 * Stopping a process and everything it started.
 *
 * `child.kill` signals the process group the shell leads, so a dev server
 * started by that shell goes down with it. That is the whole story on Linux and
 * macOS, so these wrappers are deliberately thin: they exist so no caller has to
 * remember the try/catch, and an already-dead child never takes the session
 * down with it.
 */

/** Kill `child` and everything it started. Never throws. */
export function killTree(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
  try {
    child.kill(signal);
  } catch {
    /* already gone */
  }
}

/**
 * Synchronous variant for `process.on("exit")`, where nothing async can run.
 * Never throws.
 */
export function killTreeSync(child: ChildProcess): void {
  killTree(child);
}

/**
 * Kill a process tree by pid, synchronously. Used for children whose handle we
 * do not own, such as an MCP stdio server spawned by the SDK transport.
 */
export function killPidTreeSync(pid: number | undefined): void {
  if (!pid) return;
  try {
    process.kill(pid, "SIGTERM");
  } catch {
    /* already gone */
  }
}
