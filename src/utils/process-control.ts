import { type ChildProcess, execFileSync } from "node:child_process";
import fs from "node:fs";

/**
 * Stopping a process and everything it started.
 *
 * `child.kill` alone only signals the direct child: a shell's children (the
 * dev server, the `sleep`, the test runner) survive it and keep the stdout
 * pipes open, which hangs execFile's callback and orphans the work. So walk
 * the descendant tree first (deepest first, so nothing respawns), then signal
 * the child itself. Synchronous throughout — killTreeSync runs inside
 * process.on("exit"), where nothing async can run. Never throws.
 */

/** Direct child pids of `pid`, via /proc on Linux and pgrep elsewhere. */
function childPids(pid: number): number[] {
  if (process.platform === "linux") {
    try {
      const raw = fs.readFileSync(`/proc/${pid}/task/${pid}/children`, "utf8");
      return raw.split(/\s+/).filter(Boolean).map(Number);
    } catch {
      return [];
    }
  }
  try {
    const out = execFileSync("pgrep", ["-P", String(pid)], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out.split(/\s+/).filter(Boolean).map(Number);
  } catch {
    return [];
  }
}

function killDescendants(pid: number, signal: NodeJS.Signals, seen: Set<number>): void {
  if (seen.has(pid)) return;
  seen.add(pid);
  for (const childPid of childPids(pid)) {
    killDescendants(childPid, signal, seen);
    try {
      process.kill(childPid, signal);
    } catch {
      /* already gone */
    }
  }
}

/** Kill `child` and everything it started. Never throws. */
export function killTree(child: ChildProcess, signal: NodeJS.Signals = "SIGTERM"): void {
  if (child.pid) {
    killDescendants(child.pid, signal, new Set());
  }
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
