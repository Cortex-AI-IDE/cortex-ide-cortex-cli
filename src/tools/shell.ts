/**
 * Which shell runs the agent's commands.
 *
 * macOS and Linux always have /bin/sh. A normal Windows machine has neither
 * sh nor bash, so commands that called `sh -c` failed there (and Node's exec()
 * quietly used cmd.exe instead). On Windows the order is: CORTEX_SHELL if set,
 * then Git Bash, then PowerShell 7 (pwsh), then Windows PowerShell.
 * C:\Windows\System32\bash.exe is skipped: it launches WSL, which runs in a
 * different filesystem from the project.
 */

import * as fs from "fs";
import * as path from "path";

export type ShellKind = "sh" | "bash" | "powershell";

export interface ShellSpec {
  kind: ShellKind;
  /** Executable to run. */
  file: string;
  /** Arguments that make the shell run `command` and exit. */
  args: (command: string) => string[];
  /** Short name for the model and the tool description, e.g. "PowerShell". */
  label: string;
}

interface ResolveOptions {
  platform?: NodeJS.Platform;
  env?: NodeJS.ProcessEnv;
  /** Whether a file exists (injected in tests). */
  exists?: (file: string) => boolean;
}

const posixShell = (file: string, kind: ShellKind = "sh"): ShellSpec => ({
  kind,
  file,
  args: (command) => ["-c", command],
  label: kind === "bash" ? "bash" : "sh",
});

const powerShell = (file: string, label: string): ShellSpec => ({
  kind: "powershell",
  file,
  args: (command) => ["-NoProfile", "-NonInteractive", "-Command", command],
  label,
});

function isWslLauncher(file: string, env: NodeJS.ProcessEnv): boolean {
  const systemRoot = (env.SystemRoot || env.SYSTEMROOT || "C:\\Windows").toLowerCase();
  return path.win32.normalize(file).toLowerCase().startsWith(path.win32.join(systemRoot, "system32").toLowerCase());
}

/** First match for `name` on PATH (Windows rules: `;`-separated, try each PATHEXT). */
function whichWindows(name: string, env: NodeJS.ProcessEnv, exists: (file: string) => boolean): string[] {
  const dirs = (env.Path || env.PATH || "").split(";").filter(Boolean);
  return dirs.map((dir) => path.win32.join(dir, name)).filter((file) => exists(file));
}

export function resolveShell(options: ResolveOptions = {}): ShellSpec {
  const platform = options.platform ?? process.platform;
  const env = options.env ?? process.env;
  const exists = options.exists ?? ((file: string) => fs.existsSync(file));

  if (platform !== "win32") return posixShell("/bin/sh");

  const override = env.CORTEX_SHELL?.trim();
  if (override) {
    const base = path.win32.basename(override).toLowerCase();
    if (base.startsWith("pwsh") || base.startsWith("powershell")) return powerShell(override, "PowerShell");
    return { ...posixShell(override, "bash"), label: "bash" };
  }

  const gitBashCandidates = [
    ...[env.ProgramFiles, env["ProgramFiles(x86)"], env.LOCALAPPDATA && path.win32.join(env.LOCALAPPDATA, "Programs")]
      .filter((dir): dir is string => Boolean(dir))
      .map((dir) => path.win32.join(dir, "Git", "bin", "bash.exe")),
    ...whichWindows("bash.exe", env, exists),
  ];
  const gitBash = gitBashCandidates.find((file) => exists(file) && !isWslLauncher(file, env));
  if (gitBash) return { ...posixShell(gitBash, "bash"), label: "Git Bash" };

  const pwsh = whichWindows("pwsh.exe", env, exists)[0];
  if (pwsh) return powerShell(pwsh, "PowerShell");
  return powerShell("powershell.exe", "Windows PowerShell");
}

let cached: ShellSpec | undefined;

/** The shell for this process, resolved once. */
export function getShell(): ShellSpec {
  cached ??= resolveShell();
  return cached;
}

const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: "macOS", linux: "Linux", win32: "Windows" };

/** One line for the system prompt, so the model writes commands for the right shell. */
export function describePlatform(platform: NodeJS.Platform = process.platform, shell: ShellSpec = getShell()): string {
  const os = OS_NAMES[platform] ?? platform;
  const hint = shell.kind === "powershell" ? "; write PowerShell commands, not bash" : "";
  return `Platform: ${os} (commands run in ${shell.label}${hint})`;
}
