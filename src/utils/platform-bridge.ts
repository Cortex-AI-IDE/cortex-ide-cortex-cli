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

/** Ways to put text on the clipboard; text is fed to the command's stdin. */
export function clipboardWriteCandidates(ctx: PlatformContext): Launcher[] {
  if (isWsl(ctx)) {
    return [
      { file: "clip.exe", args: [] },
      { file: "wl-copy", args: [] },
      { file: "xclip", args: ["-selection", "clipboard"] },
      { file: "xsel", args: ["--clipboard", "--input"] },
    ];
  }
  if (ctx.platform === "win32") {
    return [{ file: "clip", args: [] }];
  }
  if (ctx.platform === "darwin") {
    return [{ file: "pbcopy", args: [] }];
  }
  if (ctx.env.WAYLAND_DISPLAY) {
    return [
      { file: "wl-copy", args: [] },
      { file: "xclip", args: ["-selection", "clipboard"] },
      { file: "xsel", args: ["--clipboard", "--input"] },
    ];
  }
  return [
    { file: "xclip", args: ["-selection", "clipboard"] },
    { file: "xsel", args: ["--clipboard", "--input"] },
  ];
}

/** Ways to read text back from the clipboard, best first. */
export function clipboardReadCandidates(ctx: PlatformContext): Launcher[] {
  const powershell = { file: "powershell.exe", args: ["-NoProfile", "-Command", "Get-Clipboard"] };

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
