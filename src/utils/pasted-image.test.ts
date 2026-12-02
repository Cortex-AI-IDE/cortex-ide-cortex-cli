import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  imageFromBytes,
  imageFromText,
  macClipboardScript,
  readMacClipboardImage,
  readWindowsClipboardImage,
  savePastedImage,
  sniffImageFormat,
  windowsClipboardScript,
} from "./pasted-image";

/** Minimal but real-enough headers so magic-byte sniffing has something to read. */
const PNG_BYTES = Uint8Array.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
]);
const JPEG_BYTES = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01]);
const GIF_BYTES = Uint8Array.from([0x47, 0x49, 0x46, 0x38, 0x39, 0x61, 0x01, 0x00, 0x01, 0x00, 0x00, 0x00]);
const WEBP_BYTES = Uint8Array.from([
  0x52, 0x49, 0x46, 0x46, 0x24, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50, 0x38, 0x20,
]);
const BMP_BYTES = Uint8Array.from([0x42, 0x4d, 0x36, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x36, 0x00]);

describe("sniffImageFormat", () => {
  it("identifies the formats a vision model can take", () => {
    expect(sniffImageFormat(PNG_BYTES)).toEqual({ mediaType: "image/png", ext: "png" });
    expect(sniffImageFormat(JPEG_BYTES)).toEqual({ mediaType: "image/jpeg", ext: "jpg" });
    expect(sniffImageFormat(GIF_BYTES)).toEqual({ mediaType: "image/gif", ext: "gif" });
    expect(sniffImageFormat(WEBP_BYTES)).toEqual({ mediaType: "image/webp", ext: "webp" });
    expect(sniffImageFormat(BMP_BYTES)).toEqual({ mediaType: "image/bmp", ext: "bmp" });
  });

  it("rejects text and truncated input", () => {
    expect(sniffImageFormat(new TextEncoder().encode("hello there, this is prose"))).toBeNull();
    expect(sniffImageFormat(new TextEncoder().encode("[Image #1]"))).toBeNull();
    expect(sniffImageFormat(Uint8Array.from([0x89, 0x50]))).toBeNull();
  });
});

describe("imageFromBytes", () => {
  it("returns the original bytes alongside the detected format", () => {
    const image = imageFromBytes(PNG_BYTES);
    expect(image?.mediaType).toBe("image/png");
    expect(image?.data).toBe(PNG_BYTES);
  });

  it("returns null for non-image bytes", () => {
    expect(imageFromBytes(new TextEncoder().encode("just some pasted code"))).toBeNull();
  });
});

describe("imageFromText", () => {
  it("decodes a data URL", () => {
    const dataUrl = `data:image/png;base64,${Buffer.from(PNG_BYTES).toString("base64")}`;
    const image = imageFromText(dataUrl);
    expect(image?.mediaType).toBe("image/png");
    expect(Array.from(image?.data ?? [])).toEqual(Array.from(PNG_BYTES));
  });

  it("decodes a bare base64 blob that turns out to be an image", () => {
    const blob = Buffer.concat([Buffer.from(PNG_BYTES), Buffer.alloc(700)]).toString("base64");
    const image = imageFromText(blob);
    expect(image?.mediaType).toBe("image/png");
  });

  it("leaves ordinary text alone", () => {
    expect(imageFromText("Here is a normal sentence about images.")).toBeNull();
    expect(imageFromText("const x = 1;\nconsole.log(x);")).toBeNull();
  });

  it("does not treat a base64 blob of non-image data as an image", () => {
    const blob = Buffer.from("the quick brown fox ".repeat(80)).toString("base64");
    expect(imageFromText(blob)).toBeNull();
  });
});

describe("savePastedImage", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-paste-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("writes the bytes to disk with the detected extension", () => {
    const savedPath = savePastedImage(
      { mediaType: "image/png", ext: "png", data: PNG_BYTES },
      { dir: tempDir, now: 1_700_000_000_000 },
    );

    expect(savedPath.startsWith(tempDir)).toBe(true);
    expect(savedPath.endsWith(".png")).toBe(true);
    expect(path.basename(savedPath).startsWith("paste-1700000000000-")).toBe(true);
    expect(Array.from(fs.readFileSync(savedPath))).toEqual(Array.from(PNG_BYTES));
  });

  it("creates the target directory when it does not exist yet", () => {
    const nested = path.join(tempDir, "deep", "nested");
    const savedPath = savePastedImage({ mediaType: "image/jpeg", ext: "jpg", data: JPEG_BYTES }, { dir: nested });

    expect(fs.existsSync(savedPath)).toBe(true);
    expect(savedPath.endsWith(".jpg")).toBe(true);
  });
});

type Runner = (cmd: string, args: string[], encoding: "utf8" | "buffer") => string | Buffer | null;

/** Records what the reader asked the OS for, so the test can prove the order. */
function recordingRunner(answer: (cmd: string, args: string[]) => string | Buffer | null) {
  const calls: string[] = [];
  const runner: Runner = (cmd, args) => {
    calls.push(cmd);
    return answer(cmd, args);
  };
  return { runner, calls };
}

describe("macOS clipboard reader", () => {
  it("uses pngpaste when it is installed, without calling osascript", () => {
    const { runner, calls } = recordingRunner((cmd) => (cmd === "pngpaste" ? Buffer.from(PNG_BYTES) : null));

    const result = readMacClipboardImage(runner, () => Buffer.from([]));

    expect(result?.mediaType).toBe("image/png");
    expect(Array.from(result?.data ?? [])).toEqual(Array.from(PNG_BYTES));
    expect(calls).toEqual(["pngpaste"]);
  });

  it("falls back to the built in osascript reader when pngpaste is missing", () => {
    // This is the case that used to end in a silent text fallback on a Mac
    // without Homebrew.
    const { runner, calls } = recordingRunner((cmd) => {
      if (cmd === "pngpaste") return null;
      if (cmd === "osascript") return "OK";
      return null;
    });

    const result = readMacClipboardImage(runner, () => Buffer.from(PNG_BYTES));

    expect(result?.mediaType).toBe("image/png");
    expect(Array.from(result?.data ?? [])).toEqual(Array.from(PNG_BYTES));
    expect(calls).toEqual(["pngpaste", "osascript"]);
  });

  it("returns null when the clipboard holds no image", () => {
    const { runner } = recordingRunner((cmd) => (cmd === "pngpaste" ? null : "NO_IMAGE"));

    expect(readMacClipboardImage(runner, () => Buffer.from(PNG_BYTES))).toBeNull();
  });

  it("returns null when neither reader exists", () => {
    const { runner } = recordingRunner(() => null);

    expect(readMacClipboardImage(runner, () => Buffer.from(PNG_BYTES))).toBeNull();
  });

  it("deletes the temp file it asked osascript to write", () => {
    let writtenPath = "";
    const runner: Runner = (cmd, args) => {
      if (cmd !== "osascript") return null;
      const match = /POSIX file "([^"]+)"/.exec(args[1] ?? "");
      writtenPath = match?.[1] ?? "";
      fs.writeFileSync(writtenPath, Buffer.from(PNG_BYTES));
      return "OK";
    };

    const result = readMacClipboardImage(runner, (filePath) => fs.readFileSync(filePath));

    expect(result?.mediaType).toBe("image/png");
    expect(writtenPath.length).toBeGreaterThan(0);
    expect(fs.existsSync(writtenPath)).toBe(false);
  });
});

describe("Windows clipboard reader", () => {
  it("saves the clipboard image with PowerShell and reads it back", () => {
    const { runner, calls } = recordingRunner((cmd) => (cmd === "powershell.exe" ? "OK" : null));

    const result = readWindowsClipboardImage(runner, () => Buffer.from(PNG_BYTES));

    expect(result?.mediaType).toBe("image/png");
    expect(Array.from(result?.data ?? [])).toEqual(Array.from(PNG_BYTES));
    expect(calls).toEqual(["powershell.exe"]);
  });

  it("returns null when the clipboard holds no image", () => {
    const { runner } = recordingRunner(() => "NO_IMAGE");

    expect(readWindowsClipboardImage(runner, () => Buffer.from(PNG_BYTES))).toBeNull();
  });

  it("returns null when PowerShell is unavailable", () => {
    const { runner } = recordingRunner(() => null);

    expect(readWindowsClipboardImage(runner, () => Buffer.from(PNG_BYTES))).toBeNull();
  });
});

describe("clipboard helper scripts", () => {
  it("asks AppleScript for a PNG and names the target file", () => {
    const script = macClipboardScript("/tmp/shot.png");

    expect(script).toContain("\u00abclass PNGf\u00bb");
    expect(script).toContain("NO_IMAGE");
    expect(script).toContain("POSIX file");
  });

  it("asks PowerShell for the clipboard image and names the target file", () => {
    const script = windowsClipboardScript("shot.png");

    expect(script).toContain("System.Windows.Forms.Clipboard]::GetImage()");
    expect(script).toContain("shot.png");
    expect(script).toContain("NO_IMAGE");
  });
});
