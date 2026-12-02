import { type ChildProcess, spawn } from "node:child_process";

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
