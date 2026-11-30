import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { imageFromBytes, imageFromText, savePastedImage, sniffImageFormat } from "./pasted-image";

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
