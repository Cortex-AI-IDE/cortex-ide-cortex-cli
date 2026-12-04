import { type ChildProcess, spawn, spawnSync } from "node:child_process";

/**
 * Stopping a process the way each platform actually stops it.
 *
 * On POSIX `child.kill` signals the process group that the shell leads, so a
 * dev server started by that shell goes down with it. On Windows the same call
 * is `TerminateProcess` on the shell alone: the grandchild survives, keeps the
 * port, and the next `npm run dev` fails with EADDRINUSE for no visible reason.
 * `taskkill /T /F` walks the tree, which is the Windows answer.
 */

export interface KillCommand {
  file: string;
  args: string[];
}

/**
 * The command that kills a whole tree, or null when the plain signal is the
 * right tool. Injected platform so this is testable off Windows.
 */
export function killTreeCommand(platform: NodeJS.Platform, pid: number | undefined): KillCommand | null {
  if (platform !== "win32") return null;
  if (!pid) return null;
  return { file: "taskkill", args: ["/pid", String(pid), "/T", "/F"] };
}

/** Kill `child` and everything it started. Never throws. */
export function killTree(
  child: ChildProcess,
  signal: NodeJS.Signals = "SIGTERM",
  platform: NodeJS.Platform = process.platform,
): void {
  const command = killTreeCommand(platform, child.pid);

  if (!command) {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
    return;
  }

  try {
    const killer = spawn(command.file, command.args, { stdio: "ignore", windowsHide: true });
    // taskkill is missing on a stripped Windows image; fall back rather than
    // leaving the process running with no report.
    killer.on("error", () => {
      try {
        child.kill(signal);
      } catch {
        /* already gone */
      }
    });
    killer.unref();
  } catch {
    try {
      child.kill(signal);
    } catch {
      /* already gone */
    }
  }
}

/**
 * Synchronous variant for `process.on("exit")`, where nothing async can run.
 * `spawnSync` blocks for the lifetime of taskkill, which is milliseconds, and
 * that is acceptable at exit. Never throws.
 */
export function killTreeSync(child: ChildProcess, platform: NodeJS.Platform = process.platform): void {
  const command = killTreeCommand(platform, child.pid);

  if (!command) {
    try {
      child.kill();
    } catch {
      /* already gone */
    }
    return;
  }

  try {
    spawnSync(command.file, command.args, { stdio: "ignore", windowsHide: true, timeout: 5_000 });
  } catch {
    try {
      child.kill();
    } catch {
      /* already gone */
    }
  }
}

/**
 * Kill a process tree by pid, synchronously. Used for children whose handle we
 * do not own, such as an MCP stdio server spawned by the SDK transport.
 */
export function killPidTreeSync(pid: number | undefined, platform: NodeJS.Platform = process.platform): void {
  if (!pid) return;
  const command = killTreeCommand(platform, pid);

  if (!command) {
    try {
      process.kill(pid, "SIGTERM");
    } catch {
      /* already gone */
    }
    return;
  }

  try {
    spawnSync(command.file, command.args, { stdio: "ignore", windowsHide: true, timeout: 5_000 });
  } catch {
    try {
      process.kill(pid);
    } catch {
      /* already gone */
    }
  }
}
