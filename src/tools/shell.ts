/**
 * Which shell runs the agent's commands.
 *
 * Linux and macOS both ship /bin/sh, so that is the default and there is nothing
 * to search for. CORTEX_SHELL overrides it for someone who wants their own shell
 * (bash, zsh, fish): every POSIX shell takes a command string after `-c`.
 */

import path from "node:path";

export interface ShellSpec {
  /** Executable to run. */
  file: string;
  /** Arguments that make the shell run `command` and exit. */
  args: (command: string) => string[];
  /** Short name for the model and the tool description, e.g. "zsh". */
  label: string;
}

interface ResolveOptions {
  env?: NodeJS.ProcessEnv;
}

const posixShell = (file: string, label: string): ShellSpec => ({
  file,
  args: (command) => ["-c", command],
  label,
});

export function resolveShell(options: ResolveOptions = {}): ShellSpec {
  const override = (options.env ?? process.env).CORTEX_SHELL?.trim();
  if (!override) return posixShell("/bin/sh", "sh");

  const label = path.basename(override) || override;
  return posixShell(override, label);
}

let cached: ShellSpec | undefined;

/** The shell for this process, resolved once. */
export function getShell(): ShellSpec {
  cached ??= resolveShell();
  return cached;
}

const OS_NAMES: Partial<Record<NodeJS.Platform, string>> = { darwin: "macOS", linux: "Linux" };

/** One line for the system prompt, so the model writes commands for the right shell. */
export function describePlatform(platform: NodeJS.Platform = process.platform, shell: ShellSpec = getShell()): string {
  const os = OS_NAMES[platform] ?? platform;
  return `Platform: ${os} (commands run in ${shell.label})`;
}
