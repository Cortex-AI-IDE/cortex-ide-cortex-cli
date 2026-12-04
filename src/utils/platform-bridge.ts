import { readFileSync } from "node:fs";

/**
 * Reaching the human's desktop from the CLI, on every platform, including WSL.
 *
 * The CLI used to assume that `process.platform === "linux"` means a Linux
 * desktop with `xdg-open` and an X or Wayland clipboard. Under WSL it means
 * neither: there is no viewer and no clipboard server, so opening a sign-in
 * link did nothing and copying text went nowhere. The Windows desktop is one
 * interop call away, so this module lists the bridges in the order worth
 * trying, and the callers walk the list until one works.
 *
 * Every candidate carries its target as a single argv entry. Nothing here is
 * interpolated into a shell string: cmd.exe and PowerShell re-parse their own
 * command line, and an unquoted `&` in a URL would cut it in half.
 */

export interface PlatformContext {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
  /** Contents of /proc/version, used to recognise the WSL kernel. */
  procVersion?: string;
}

export interface Launcher {
  file: string;
  args: string[];
}

function readProcVersion(): string {
  try {
    return readFileSync("/proc/version", "utf8");
  } catch {
    return "";
  }
}

export function currentContext(): PlatformContext {
  return { platform: process.platform, env: process.env, procVersion: readProcVersion() };
}

/** Linux running under WSL: a Windows desktop, reached through interop. */
export function isWsl(ctx: PlatformContext): boolean {
  if (ctx.platform !== "linux") return false;
  if (ctx.env.WSL_DISTRO_NAME || ctx.env.WSL_INTEROP) return true;
  return /microsoft/i.test(ctx.procVersion ?? "");
}

/**
 * PowerShell opening `target` with Start-Process. The script goes in as
 * -EncodedCommand (base64 of UTF-16LE), so no shell ever parses the URL: a
 * plain argument would be re-parsed by PowerShell, and cmd.exe splits on `&`,
 * which is how 1.1.11 opened a cut-off sign-in link on Windows.
 */
function powershellOpen(target: string): Launcher {
  const script = `Start-Process '${target.replace(/'/g, "''")}'`;
  return {
    file: "powershell.exe",
    args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
  };
}

/**
 * Ways to open a URL in the human's browser, best first.
 *
 * Windows uses rundll32, which takes the URL as one argument, with PowerShell
 * behind it; never `cmd /c start`, which cuts the URL at the first `&`. Under
 * WSL the Windows binaries are reachable directly, so the URL reaches the real
 * browser.
 */
export function browserCandidates(target: string, ctx: PlatformContext): Launcher[] {
  if (isWsl(ctx)) {
    return [
      { file: "wslview", args: [target] },
      { file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", target] },
      powershellOpen(target),
      { file: "xdg-open", args: [target] },
    ];
  }
  if (ctx.platform === "win32") {
    return [{ file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", target] }, powershellOpen(target)];
  }
  if (ctx.platform === "darwin") {
    return [{ file: "open", args: [target] }];
  }
  return [{ file: "xdg-open", args: [target] }];
}

/** How the text reaches the tool: on its stdin, or through a UTF-8 temp file. */
export type ClipboardTransport = "stdin" | "file";

/**
 * A clipboard writer. `args` takes the temp file path for the "file"
 * transport, because the path only exists once the caller has written it.
 */
export interface ClipboardWriter {
  file: string;
  transport: ClipboardTransport;
  args: (tempPath?: string) => string[];
}

function powershellLauncher(script: string): Launcher {
  return {
    file: "powershell.exe",
    args: ["-NoProfile", "-NonInteractive", "-EncodedCommand", Buffer.from(script, "utf16le").toString("base64")],
  };
}

/**
 * PowerShell copying a UTF-8 file to the clipboard.
 *
 * `clip.exe` was the only Windows writer, and it is wrong twice over: it
 * decodes its stdin in the OEM code page, so "é 中文 മലയാളം" arrived as
 * mojibake, and it fails outright whenever another process holds the
 * clipboard open (clipboard managers, RDP, some security agents), which is
 * what made the TUI report "no clipboard tool found" on machines where
 * copying had worked before. Set-Clipboard reads real UTF-8 and retries
 * internally, so it goes first and clip.exe stays as the fallback.
 */
function powershellClipboardWriter(): ClipboardWriter {
  return {
    file: "powershell.exe",
    transport: "file",
    args: (tempPath) => {
      const safe = (tempPath ?? "").replace(/'/g, "''");
      const script = `Set-Clipboard -Value (Get-Content -Raw -Encoding UTF8 '${safe}')`;
      return powershellLauncher(script).args;
    },
  };
}

function stdinWriter(file: string, args: string[] = []): ClipboardWriter {
  return { file, transport: "stdin", args: () => args };
}

/** Ways to put text on the clipboard, best first. */
export function clipboardWriteCandidates(ctx: PlatformContext): ClipboardWriter[] {
  if (isWsl(ctx)) {
    return [
      powershellClipboardWriter(),
      stdinWriter("clip.exe"),
      stdinWriter("wl-copy"),
      stdinWriter("xclip", ["-selection", "clipboard"]),
      stdinWriter("xsel", ["--clipboard", "--input"]),
    ];
  }
  if (ctx.platform === "win32") {
    return [powershellClipboardWriter(), stdinWriter("clip.exe"), stdinWriter("clip")];
  }
  if (ctx.platform === "darwin") {
    return [stdinWriter("pbcopy")];
  }
  if (ctx.env.WAYLAND_DISPLAY) {
    return [
      stdinWriter("wl-copy"),
      stdinWriter("xclip", ["-selection", "clipboard"]),
      stdinWriter("xsel", ["--clipboard", "--input"]),
    ];
  }
  return [stdinWriter("xclip", ["-selection", "clipboard"]), stdinWriter("xsel", ["--clipboard", "--input"])];
}

/**
 * Ways to read text back from the clipboard, best first.
 *
 * PowerShell's stdout defaults to the OEM code page, so `Get-Clipboard` handed
 * back "é 中文" as "�??" and pasting into a prompt inserted replacement
 * characters. The command now sets OutputEncoding to UTF-8 first, which is
 * what the caller decodes as.
 */
export function clipboardReadCandidates(ctx: PlatformContext): Launcher[] {
  const powershell = powershellLauncher("[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-Clipboard");

  if (isWsl(ctx)) {
    return [
      powershell,
      { file: "wl-paste", args: ["--no-newline"] },
      { file: "xclip", args: ["-selection", "clipboard", "-o"] },
      { file: "xsel", args: ["--clipboard", "--output"] },
    ];
  }
  if (ctx.platform === "win32") {
    return [powershell];
  }
  if (ctx.platform === "darwin") {
    return [{ file: "pbpaste", args: [] }];
  }
  if (ctx.env.WAYLAND_DISPLAY) {
    return [
      { file: "wl-paste", args: ["--no-newline"] },
      { file: "xclip", args: ["-selection", "clipboard", "-o"] },
      { file: "xsel", args: ["--clipboard", "--output"] },
    ];
  }
  return [
    { file: "xclip", args: ["-selection", "clipboard", "-o"] },
    { file: "xsel", args: ["--clipboard", "--output"] },
  ];
}
