import { execFile } from "node:child_process";
import { currentContext, isWsl } from "./platform-bridge";

/**
 * Opening a file with the platform's own viewer.
 *
 * The UI used `open` on macOS and `xdg-open` everywhere else, so on Windows it
 * launched a program that does not exist and images from tool results simply
 * never opened, and under WSL `xdg-open` is just as absent. Windows now goes
 * through rundll32, which takes the path as one argument and never lets cmd.exe
 * re-parse it, and WSL goes through wslview so the file opens in a Windows app.
 */

export interface MediaOpener {
  file: string;
  args: string[];
}

export function mediaOpenerFor(platform: NodeJS.Platform, filePath: string, wsl = false): MediaOpener {
  if (platform === "win32") {
    return { file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", filePath] };
  }
  if (platform === "darwin") {
    return { file: "open", args: [filePath] };
  }
  if (wsl) {
    return { file: "wslview", args: [filePath] };
  }
  return { file: "xdg-open", args: [filePath] };
}

/**
 * Fire and forget: a missing viewer must never break the UI, and by the time
 * a failure would arrive the tool result is already on screen.
 */
export function openMediaFile(
  filePath: string,
  platform: NodeJS.Platform = process.platform,
  wsl: boolean = isWsl(currentContext()),
): void {
  try {
    const opener = mediaOpenerFor(platform, filePath, wsl);
    execFile(opener.file, opener.args, { windowsHide: true }, () => {
      /* a missing viewer is not worth a message the user cannot act on */
    });
  } catch {
    /* never let opening a screenshot take down the session */
  }
}
