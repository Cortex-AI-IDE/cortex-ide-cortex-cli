import { execFile } from "node:child_process";

/**
 * Opening a file with the platform's own viewer.
 *
 * Linux uses xdg-open and macOS uses open; both take the path as a single
 * argument, so a filename with spaces or an `&` reaches the viewer intact.
 */

export interface MediaOpener {
  file: string;
  args: string[];
}

export function mediaOpenerFor(platform: NodeJS.Platform, filePath: string): MediaOpener {
  if (platform === "darwin") {
    return { file: "open", args: [filePath] };
  }
  return { file: "xdg-open", args: [filePath] };
}

/**
 * Fire and forget: a missing viewer must never break the UI, and by the time
 * a failure would arrive the tool result is already on screen.
 */
export function openMediaFile(filePath: string, platform: NodeJS.Platform = process.platform): void {
  try {
    const opener = mediaOpenerFor(platform, filePath);
    execFile(opener.file, opener.args, () => {
      /* a missing viewer is not worth a message the user cannot act on */
    });
  } catch {
    /* never let opening a screenshot take down the session */
  }
}
