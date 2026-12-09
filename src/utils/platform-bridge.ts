/**
 * Reaching the human's desktop from the CLI: opening a URL in their browser and
 * moving text through their clipboard, on Linux and macOS.
 *
 * Each list is ordered best-first and the callers walk it until one works, so a
 * missing binary is never fatal. Every candidate carries its target as a single
 * argv entry and nothing is interpolated into a shell string, so a URL keeps its
 * `&` characters and a path keeps its spaces.
 *
 * Linux covers X11 and Wayland. A Wayland session has no X server, so
 * wl-clipboard goes first there and xclip/xsel stay behind it as the fallback.
 */

export interface PlatformContext {
  platform: NodeJS.Platform;
  env: NodeJS.ProcessEnv;
}

export interface Launcher {
  file: string;
  args: string[];
}

export function currentContext(): PlatformContext {
  return { platform: process.platform, env: process.env };
}

/** Ways to open a URL in the human's browser, best first. */
export function browserCandidates(target: string, ctx: PlatformContext): Launcher[] {
  if (ctx.platform === "darwin") {
    return [{ file: "open", args: [target] }];
  }
  return [{ file: "xdg-open", args: [target] }];
}

/** A clipboard writer. The text always arrives on the tool's stdin. */
export interface ClipboardWriter {
  file: string;
  args: string[];
}

const writer = (file: string, args: string[] = []): ClipboardWriter => ({ file, args });

/** Ways to put text on the clipboard, best first. */
export function clipboardWriteCandidates(ctx: PlatformContext): ClipboardWriter[] {
  if (ctx.platform === "darwin") {
    return [writer("pbcopy")];
  }
  if (ctx.env.WAYLAND_DISPLAY) {
    return [
      writer("wl-copy"),
      writer("xclip", ["-selection", "clipboard"]),
      writer("xsel", ["--clipboard", "--input"]),
    ];
  }
  return [writer("xclip", ["-selection", "clipboard"]), writer("xsel", ["--clipboard", "--input"])];
}

/** Ways to read text back from the clipboard, best first. */
export function clipboardReadCandidates(ctx: PlatformContext): Launcher[] {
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
