import { spawnSync } from "node:child_process";
import os from "node:os";

/**
 * Put plain text on the OS clipboard (OpenCode-style fallback when OSC 52 is not enough).
 */
export function copyTextToHostClipboard(text: string): void {
  const platform = os.platform();

  if (platform === "darwin") {
    const r = spawnSync("pbcopy", [], { input: text });
    if (r.status === 0) return;
  }

  if (platform === "linux") {
    if (process.env.WAYLAND_DISPLAY) {
      const w = spawnSync("wl-copy", [], { input: text });
      if (w.status === 0) return;
    }
    const x = spawnSync("xclip", ["-selection", "clipboard"], { input: text });
    if (x.status === 0) return;
    const s = spawnSync("xsel", ["--clipboard", "--input"], { input: text });
    if (s.status === 0) return;
  }

  if (platform === "win32") {
    const clip = spawnSync("clip", [], { input: text });
    if (clip.status === 0) return;
  }
}

/**
 * Read plain text from the OS clipboard. Terminals send Ctrl+V as a bare ^V
 * keystroke (only Ctrl+Shift+V / right-click send a bracketed paste), so the
 * app has to fetch the clipboard itself. Returns null when no reader works,
 * e.g. on Wayland without wl-clipboard installed.
 */
export function readTextFromHostClipboard(): string | null {
  const platform = os.platform();
  const readers: [string, string[]][] = [];

  if (platform === "darwin") readers.push(["pbpaste", []]);
  if (platform === "linux") {
    if (process.env.WAYLAND_DISPLAY) readers.push(["wl-paste", ["--no-newline"]]);
    readers.push(["xclip", ["-selection", "clipboard", "-o"]], ["xsel", ["--clipboard", "--output"]]);
  }
  if (platform === "win32") readers.push(["powershell", ["-NoProfile", "-Command", "Get-Clipboard"]]);

  for (const [cmd, args] of readers) {
    const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 1500 });
    if (r.status === 0 && typeof r.stdout === "string") return r.stdout;
  }
  return null;
}
