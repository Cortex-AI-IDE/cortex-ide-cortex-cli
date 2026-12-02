import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * Pasted images arrive in three shapes, and all three need to end up as a real
 * file on disk so `buildVisionUserMessages` can attach them to the model call:
 *
 *   1. raw image bytes          — bracketed paste of a clipboard image
 *   2. a `data:image/...;base64,` URL — some terminals paste the data URL as text
 *   3. a bare base64 blob       — same, minus the data URL prefix
 *
 * Anything that is not one of those stays on the plain-text path.
 */

export type ImageFormat = {
  mediaType: string;
  ext: string;
};

export type PastedImage = ImageFormat & {
  data: Uint8Array;
};

const PASTED_IMAGE_DIR = path.join(os.homedir(), ".cortex", "cli", "pasted-images");

/** Enough for a large screenshot; spawnSync truncates at maxBuffer. */
const MAX_CLIPBOARD_BYTES = 64 * 1024 * 1024;

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

function startsWith(bytes: Uint8Array, signature: number[]): boolean {
  if (bytes.length < signature.length) return false;
  return signature.every((value, index) => bytes[index] === value);
}

function asciiAt(bytes: Uint8Array, offset: number, text: string): boolean {
  if (bytes.length < offset + text.length) return false;
  for (let i = 0; i < text.length; i++) {
    if (bytes[offset + i] !== text.charCodeAt(i)) return false;
  }
  return true;
}

/**
 * Identify an image from its magic bytes. Returns null for anything that is
 * not a still image we can hand to a vision model.
 */
export function sniffImageFormat(bytes: Uint8Array): ImageFormat | null {
  if (bytes.length < 12) return null;

  if (startsWith(bytes, PNG_SIGNATURE)) {
    return { mediaType: "image/png", ext: "png" };
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) {
    return { mediaType: "image/jpeg", ext: "jpg" };
  }
  if (asciiAt(bytes, 0, "GIF87a") || asciiAt(bytes, 0, "GIF89a")) {
    return { mediaType: "image/gif", ext: "gif" };
  }
  // RIFF....WEBP
  if (asciiAt(bytes, 0, "RIFF") && asciiAt(bytes, 8, "WEBP")) {
    return { mediaType: "image/webp", ext: "webp" };
  }
  if (startsWith(bytes, [0x42, 0x4d])) {
    return { mediaType: "image/bmp", ext: "bmp" };
  }
  return null;
}

/** Sniff raw pasted bytes. */
export function imageFromBytes(bytes: Uint8Array): PastedImage | null {
  const format = sniffImageFormat(bytes);
  return format ? { ...format, data: bytes } : null;
}

const DATA_URL_RE = /^data:(image\/[a-z0-9.+-]+);base64,/i;
const BASE64_RE = /^[A-Za-z0-9+/=\s]+$/;

/**
 * Recover an image from pasted *text*. Only returns a value when the text is a
 * data URL or a base64 blob that actually decodes to a known image format, so
 * ordinary prose and code never take this branch.
 */
export function imageFromText(text: string): PastedImage | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const dataUrlMatch = DATA_URL_RE.exec(trimmed);
  if (dataUrlMatch) {
    const payload = trimmed.slice(dataUrlMatch[0].length);
    const data = decodeBase64(payload);
    if (!data) return null;
    const format = sniffImageFormat(data);
    return format ? { ...format, data } : null;
  }

  // A bare base64 blob: no data URL prefix, no spaces in the middle of a line.
  if (trimmed.length < 512 || !BASE64_RE.test(trimmed)) return null;
  const data = decodeBase64(trimmed);
  if (!data) return null;
  const format = sniffImageFormat(data);
  return format ? { ...format, data } : null;
}

function decodeBase64(value: string): Uint8Array | null {
  const compact = value.replace(/\s+/g, "");
  if (!compact) return null;
  try {
    return new Uint8Array(Buffer.from(compact, "base64"));
  } catch {
    return null;
  }
}

/**
 * Write a pasted image under `~/.cortex/cli/pasted-images/` and return its
 * absolute path. The path is what lands in the prompt, which is exactly what
 * `buildVisionUserMessages` already knows how to turn into a model image part.
 */
export function savePastedImage(image: PastedImage, options: { dir?: string; now?: number } = {}): string {
  const dir = options.dir ?? PASTED_IMAGE_DIR;
  const now = options.now ?? Date.now();
  mkdirSync(dir, { recursive: true });
  const fileName = `paste-${now}-${Math.random().toString(36).slice(2, 8)}.${image.ext}`;
  const fullPath = path.join(dir, fileName);
  writeFileSync(fullPath, image.data);
  return fullPath;
}

export function getPastedImageDir(): string {
  return PASTED_IMAGE_DIR;
}

type ClipboardRead = { data: Uint8Array; mediaType: string } | null;

function run(cmd: string, args: string[], encoding: "utf8" | "buffer"): string | Buffer | null {
  try {
    const result = spawnSync(cmd, args, {
      encoding,
      // Matches host-clipboard.ts: a missing clipboard owner must not make
      // Ctrl+V feel stuck.
      timeout: 1500,
      maxBuffer: MAX_CLIPBOARD_BYTES,
    });
    if (result.status !== 0 || result.stdout == null) return null;
    return result.stdout as string | Buffer;
  } catch {
    return null;
  }
}

/** Pick the best supported image type from a clipboard target list. */
function pickImageType(targets: string): string | null {
  const normalized = targets.toLowerCase();
  for (const candidate of ["image/png", "image/jpeg", "image/gif", "image/webp"]) {
    if (normalized.includes(candidate)) return candidate;
  }
  return null;
}

function readLinuxClipboardImage(): ClipboardRead {
  const wayland = Boolean(process.env.WAYLAND_DISPLAY);

  if (wayland) {
    const types = run("wl-paste", ["--list-types"], "utf8");
    if (typeof types === "string") {
      const type = pickImageType(types);
      if (type) {
        const data = run("wl-paste", ["--type", type, "--no-newline"], "buffer");
        if (Buffer.isBuffer(data) && data.length > 0) {
          return { data: new Uint8Array(data), mediaType: type };
        }
      }
    }
  }

  const targets = run("xclip", ["-selection", "clipboard", "-t", "TARGETS", "-o"], "utf8");
  if (typeof targets === "string") {
    const type = pickImageType(targets);
    if (type) {
      const data = run("xclip", ["-selection", "clipboard", "-t", type, "-o"], "buffer");
      if (Buffer.isBuffer(data) && data.length > 0) {
        return { data: new Uint8Array(data), mediaType: type };
      }
    }
  }

  return null;
}

type Runner = (cmd: string, args: string[], encoding: "utf8" | "buffer") => string | Buffer | null;
type ReadImageFile = (path: string) => Buffer;

export function readMacClipboardImage(
  runTool: Runner = run,
  readImageFile: ReadImageFile = readFileSync,
): ClipboardRead {
  // 1. pngpaste, when the user happens to have it: fastest and lossless.
  const pasted = runTool("pngpaste", ["-"], "buffer");
  if (Buffer.isBuffer(pasted) && pasted.length > 0) {
    return { data: new Uint8Array(pasted), mediaType: "image/png" };
  }

  // 2. osascript, which ships with macOS. Without this, a user who never ran
  // `brew install pngpaste` got a silent text fallback on every screenshot.
  return readClipboardImageViaFile(runTool, readImageFile, "mac", "osascript", (targetPath) => [
    "-e",
    macClipboardScript(targetPath),
  ]);
}

/** The AppleScript that writes the clipboard image to `targetPath`. */
export function macClipboardScript(targetPath: string): string {
  return [
    "try",
    "  set imgData to the clipboard as \u00abclass PNGf\u00bb",
    "on error",
    '  return "NO_IMAGE"',
    "end try",
    `set outFile to POSIX file "${targetPath}"`,
    "set fh to open for access outFile with write permission",
    "set eof fh to 0",
    "write imgData to fh",
    "close access fh",
    'return "OK"',
  ].join("\n");
}

/** The PowerShell that saves the clipboard image to `targetPath`. */
export function windowsClipboardScript(targetPath: string): string {
  return [
    "Add-Type -AssemblyName System.Windows.Forms",
    "$img = [System.Windows.Forms.Clipboard]::GetImage()",
    "if ($img -eq $null) { 'NO_IMAGE'; exit 0 }",
    `$img.Save('${targetPath}', [System.Drawing.Imaging.ImageFormat]::Png)`,
    "'OK'",
  ].join("; ");
}

export function readWindowsClipboardImage(
  runTool: Runner = run,
  readImageFile: ReadImageFile = readFileSync,
): ClipboardRead {
  // Windows has no clipboard image reader on the command line, and PowerShell
  // is on every Windows machine, so this needs no extra install.
  return readClipboardImageViaFile(runTool, readImageFile, "win", "powershell.exe", (targetPath) => [
    "-NoProfile",
    "-NonInteractive",
    "-Command",
    windowsClipboardScript(targetPath),
  ]);
}

/**
 * Run a helper that writes the clipboard image to a temp file, then read and
 * delete that file. Returns null for "no image" and for "helper missing",
 * because both mean the same thing to the caller: fall back to text.
 */
function readClipboardImageViaFile(
  runTool: Runner,
  readImageFile: ReadImageFile,
  prefix: string,
  command: string,
  buildArgs: (targetPath: string) => string[],
): ClipboardRead {
  const targetPath = tempImagePath(prefix);

  try {
    const result = runTool(command, buildArgs(targetPath), "utf8");
    if (typeof result !== "string" || !result.includes("OK")) return null;

    const bytes = readImageFile(targetPath);
    if (!bytes || bytes.length === 0) return null;
    return { data: new Uint8Array(bytes), mediaType: "image/png" };
  } catch {
    return null;
  } finally {
    try {
      unlinkSync(targetPath);
    } catch {
      /* the helper never created it */
    }
  }
}

function tempImagePath(prefix: string): string {
  const unique = Math.random().toString(36).slice(2, 8);
  return path.join(os.tmpdir(), `cortex-clipboard-${prefix}-${process.pid}-${Date.now()}-${unique}.png`);
}

/**
 * Read an image off the OS clipboard. Returns null when the clipboard holds no
 * image or no reader is installed — callers fall back to the text path.
 */
export function readImageFromHostClipboard(platform: NodeJS.Platform = os.platform()): PastedImage | null {
  let raw: ClipboardRead = null;
  if (platform === "linux") raw = readLinuxClipboardImage();
  else if (platform === "darwin") raw = readMacClipboardImage();
  else if (platform === "win32") raw = readWindowsClipboardImage();

  if (!raw) return null;

  // Trust the bytes over the advertised type: some apps mislabel targets.
  const format = sniffImageFormat(raw.data) ?? {
    mediaType: raw.mediaType,
    ext: raw.mediaType.split("/")[1] ?? "png",
  };
  return { ...format, data: raw.data };
}
