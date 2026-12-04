import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  type ClipboardWriter,
  clipboardReadCandidates,
  clipboardWriteCandidates,
  currentContext,
  type PlatformContext,
} from "./platform-bridge";

/**
 * Plain-text clipboard access, through the bridges in platform-bridge.ts.
 *
 * Three bugs lived here. Under WSL the only candidates were `wl-copy`/`xclip`/
 * `xsel`, none of which a default WSL distribution has, so copying silently
 * did nothing while the UI still said "Copied". The calls had no timeout, so a
 * `wl-copy` with no compositor behind it left the whole CLI frozen. And the
 * Windows path went through `clip.exe`, which decodes stdin in the OEM code
 * page: "é 中文 മലയാളം" came back as mojibake, and a clipboard held open by
 * another process made it fail, which surfaced as "no clipboard tool found".
 * All three are fixed: Windows goes through PowerShell `Set-Clipboard` reading
 * a real UTF-8 file, `clip.exe` remains as a fallback, every call is bounded,
 * and the write reports whether it really happened.
 */

export interface ClipboardDeps {
  ctx?: PlatformContext;
  /** Injected so tests never touch the real clipboard. */
  run?: (file: string, args: string[], input?: string) => { status: number | null; stdout?: string; stderr?: string };
  /** Injected so tests never write to the real temp directory. */
  withTempFile?: (contents: string, use: (path: string) => boolean) => boolean;
}

const CLIPBOARD_TIMEOUT_MS = 2000;
/** PowerShell needs longer to start than a native clipboard tool. */
const POWERSHELL_TIMEOUT_MS = 8000;

function defaultRun(
  file: string,
  args: string[],
  input?: string,
): { status: number | null; stdout?: string; stderr?: string } {
  const isPowerShell = /^powershell(\.exe)?$/i.test(file);
  const result = spawnSync(file, args, {
    input,
    encoding: "utf8",
    timeout: isPowerShell ? POWERSHELL_TIMEOUT_MS : CLIPBOARD_TIMEOUT_MS,
    windowsHide: true,
  });
  return {
    status: result.status,
    stdout: typeof result.stdout === "string" ? result.stdout : undefined,
    stderr: typeof result.stderr === "string" ? result.stderr : undefined,
  };
}

/**
 * Writes `contents` to a private UTF-8 temp file, runs `use` with the path, and
 * always removes the file. `use` returning true stops the caller's loop.
 */
function defaultWithTempFile(contents: string, use: (path: string) => boolean): boolean {
  const dir = mkdtempSync(join(tmpdir(), "cortex-clip-"));
  const path = join(dir, "clipboard.txt");
  try {
    writeFileSync(path, contents, "utf8");
    return use(path);
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* a leftover temp file is not worth failing the copy over */
    }
  }
}

/** Returns true only when a clipboard tool really took the text. */
export function copyTextToHostClipboard(text: string, deps: ClipboardDeps = {}): boolean {
  const ctx = deps.ctx ?? currentContext();
  const run = deps.run ?? defaultRun;
  const withTempFile = deps.withTempFile ?? defaultWithTempFile;

  const attempt = (writer: ClipboardWriter): boolean => {
    if (writer.transport === "stdin") {
      try {
        return run(writer.file, writer.args(), text).status === 0;
      } catch {
        return false;
      }
    }
    // The file transport needs the path before it can build its arguments.
    return withTempFile(text, (path) => {
      try {
        return run(writer.file, writer.args(path)).status === 0;
      } catch {
        return false;
      }
    });
  };

  for (const writer of clipboardWriteCandidates(ctx)) {
    if (attempt(writer)) return true;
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
