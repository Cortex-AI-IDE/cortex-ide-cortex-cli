import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { savePastedImage } from "../utils/pasted-image";
import { buildVisionUserMessages, extractImageSourcesFromPrompt } from "./vision-input";

describe("buildVisionUserMessages", () => {
  let tempDir: string;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-vision-"));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it("builds a multimodal user message when the prompt contains a local image path", async () => {
    const imagePath = path.join(tempDir, "screen.png");
    fs.writeFileSync(imagePath, Buffer.from([1, 2, 3, 4]));

    const messages = await buildVisionUserMessages(`Validate the image at ${imagePath}`, tempDir);

    expect(messages).toHaveLength(1);
    expect(messages[0]?.role).toBe("user");
    expect(Array.isArray(messages[0]?.content)).toBe(true);

    const content = messages[0]?.content as Array<Record<string, unknown>>;
    expect(content[0]).toMatchObject({
      type: "file",
      mediaType: "image/png",
    });
    expect(content[0]?.data).toBeInstanceOf(Uint8Array);
    expect(content[1]).toMatchObject({
      type: "text",
      text: `Validate the image at ${imagePath}`,
    });
  });

  it("attaches an image saved by the paste pipeline", async () => {
    // Mirrors what app.tsx does: paste -> savePastedImage -> token replaced by
    // the saved path -> the prompt the agent receives.
    const savedPath = savePastedImage(
      {
        mediaType: "image/png",
        ext: "png",
        data: Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]),
      },
      { dir: tempDir },
    );

    const messages = await buildVisionUserMessages(
      `[Image #1] what is wrong here?`.replace("[Image #1]", savedPath),
      tempDir,
    );

    const content = messages[0]?.content as Array<Record<string, unknown>>;
    expect(content[0]).toMatchObject({ type: "file", mediaType: "image/png" });
    expect(content[1]).toMatchObject({ type: "text", text: `${savedPath} what is wrong here?` });
  });

  it("recognizes webp and gif pastes too", async () => {
    const webpPath = path.join(tempDir, "shot.webp");
    fs.writeFileSync(webpPath, Buffer.from([1, 2, 3, 4]));

    const messages = await buildVisionUserMessages(webpPath, tempDir);

    const content = messages[0]?.content as Array<Record<string, unknown>>;
    expect(content[0]).toMatchObject({ type: "file", mediaType: "image/webp" });
  });

  it("recognizes shell-escaped screenshot paths", async () => {
    const imageName = "Screenshot 2026-05-06 at 10.02.18.png";
    const imagePath = path.join(tempDir, imageName);
    fs.writeFileSync(imagePath, Buffer.from([1, 2, 3, 4]));
    const escapedPath = path.join(tempDir, "Screenshot\\ 2026-05-06\\ at\\ 10.02.18.png");

    const messages = await buildVisionUserMessages(`${escapedPath}\nExplain this image`, tempDir);

    const content = messages[0]?.content as Array<Record<string, unknown>>;
    expect(content[0]).toMatchObject({
      type: "file",
      mediaType: "image/png",
    });
    expect(content[0]?.data).toBeInstanceOf(Uint8Array);
    expect(content[1]).toMatchObject({
      type: "text",
      text: `${escapedPath}\nExplain this image`,
    });
  });
});

describe("extractImageSourcesFromPrompt", () => {
  it("recognizes a Windows drive-letter path, which POSIX-only matching used to drop", () => {
    expect(extractImageSourcesFromPrompt("look at C:\\Users\\me\\shots\\screen.png please")).toEqual([
      "C:\\Users\\me\\shots\\screen.png",
    ]);
  });

  it("recognizes a UNC path", () => {
    expect(extractImageSourcesFromPrompt("open \\\\server\\share\\a.jpg")).toEqual(["\\\\server\\share\\a.jpg"]);
  });

  it("still recognizes POSIX, file and http sources", () => {
    expect(extractImageSourcesFromPrompt("/tmp/a.png")).toEqual(["/tmp/a.png"]);
    expect(extractImageSourcesFromPrompt("file:///tmp/a.gif")).toEqual(["file:///tmp/a.gif"]);
    expect(extractImageSourcesFromPrompt("https://example.com/a.webp")).toEqual(["https://example.com/a.webp"]);
  });

  it("does not treat a bare drive letter or a non-image file as an image", () => {
    expect(extractImageSourcesFromPrompt("C: is a drive")).toEqual([]);
    expect(extractImageSourcesFromPrompt("C:\\notes\\readme.txt")).toEqual([]);
  });
});
