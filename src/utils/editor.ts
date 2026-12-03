import { spawn } from "node:child_process";

/**
 * Handing the terminal to `$EDITOR` from inside the picker.
 *
 * opentui has no suspend/resume hook, so the sequence is done by hand: leave
 * the alternate screen, release raw mode, run the editor with inherited stdio,
 * then re-enter the alternate screen and take raw mode back. Every step is
 * wrapped, because a failed editor must never leave the TUI stuck on a black
 * screen with no echo.
 */

/** `$VISUAL` wins over `$EDITOR`, matching how shells and git order them. */
export function resolveEditorCommand(env: NodeJS.ProcessEnv): string | null {
  const candidates = [env.VISUAL, env.EDITOR];
  for (const candidate of candidates) {
    const trimmed = candidate?.trim();
    if (trimmed) return trimmed;
  }
  return null;
}

export interface OpenInEditorResult {
  opened: boolean;
  /** Present when the editor was not started at all. */
  reason?: "no-editor" | "spawn-failed";
}

function setRawMode(enable: boolean): void {
  const stdin = process.stdin;
  if (typeof stdin.setRawMode !== "function") return;
  try {
    stdin.setRawMode(enable);
  } catch {
    /* not a tty, or already in that state */
  }
}

/**
 * Opens `filePath` in the user's editor and resolves once it exits.
 *
 * `command` is passed through a shell because `$EDITOR` is routinely something
 * like `code --wait`, which would otherwise be looked up as a single binary
 * name that does not exist.
 */
export function openInEditor(
  filePath: string,
  options: { env?: NodeJS.ProcessEnv; stdout?: NodeJS.WriteStream } = {},
): Promise<OpenInEditorResult> {
  const command = resolveEditorCommand(options.env ?? process.env);
  if (!command) return Promise.resolve({ opened: false, reason: "no-editor" });

  const out = options.stdout ?? process.stdout;
  const enterAlt = "\u001b[?1049l"; // leave the alternate screen
  const exitAlt = "\u001b[?1049h\u001b[H"; // back in, cursor home

  out.write(enterAlt);
  setRawMode(false);

  return new Promise<OpenInEditorResult>((resolve) => {
    let settled = false;
    const finish = (result: OpenInEditorResult) => {
      if (settled) return;
      settled = true;
      out.write(exitAlt);
      setRawMode(true);
      resolve(result);
    };

    try {
      const child = spawn(command, [filePath], { stdio: "inherit", shell: true });
      child.on("error", () => finish({ opened: false, reason: "spawn-failed" }));
      child.on("close", () => finish({ opened: true }));
    } catch {
      finish({ opened: false, reason: "spawn-failed" });
    }
  });
}
