import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../account/voice", () => ({
  MAX_VOICE_BYTES: 10 * 1024 * 1024,
  transcribeWithCortex: vi.fn(),
}));

import { MAX_VOICE_BYTES, transcribeWithCortex } from "../account/voice";
import type { SlackApi } from "./api";
import { formatSlackAudioTranscript, getSlackAudioSource, transcribeSlackAudioMessage } from "./audio-input";

const audioFile = {
  mimetype: "audio/mp4",
  name: "clip.m4a",
  size: 2048,
  url_private_download: "https://files.slack.com/files-pri/T1-F1/download/clip.m4a",
};

beforeEach(() => {
  vi.mocked(transcribeWithCortex).mockReset();
});

describe("Slack audio detection", () => {
  it("picks an audio file, ignoring images, external files and non-files", () => {
    expect(getSlackAudioSource({ files: [audioFile] })).toEqual({
      fileId: audioFile.url_private_download,
      fileName: "clip.m4a",
      mimeType: "audio/mp4",
      size: 2048,
    });
    expect(getSlackAudioSource({ files: [{ ...audioFile, mode: "external" }] })).toBeNull();
    expect(getSlackAudioSource({ files: [{ mimetype: "image/png", url_private_download: "x" }] })).toBeNull();
    expect(getSlackAudioSource({ files: [{ mimetype: "audio/ogg" }] })).toBeNull();
    expect(getSlackAudioSource({})).toBeNull();
  });

  it("recognises Slack's MP4 voice messages, which use video/mp4", () => {
    // Slack records voice as audio-only MP4 with a video mimetype.
    const mp4Voice = {
      ...audioFile,
      mimetype: "video/mp4",
      filetype: "mp4",
      name: "audio_message.mp4",
    };
    expect(getSlackAudioSource({ files: [mp4Voice] })).toMatchObject({
      mimeType: "audio/mp4",
      fileName: "audio_message.mp4",
    });

    // The waveform is the most explicit signal Slack gives.
    expect(
      getSlackAudioSource({ files: [{ ...mp4Voice, name: "clip.mp4", audio_wave_samples: [1, 2] }] }),
    ).not.toBeNull();
    expect(
      getSlackAudioSource({
        files: [{ ...mp4Voice, name: "clip.mp4", media_display_type: "audio" }],
      }),
    ).not.toBeNull();
  });

  it("does not mistake a real MP4 video for a voice clip", () => {
    expect(
      getSlackAudioSource({
        files: [
          {
            mimetype: "video/mp4",
            filetype: "mp4",
            name: "holiday.mp4",
            url_private_download: "https://files.slack.com/holiday.mp4",
          },
        ],
      }),
    ).toBeNull();
  });

  it("labels the transcript the way the TUI expects", () => {
    expect(formatSlackAudioTranscript("open the file")).toBe("[Voice transcript] open the file");
  });
});

describe("Slack audio transcription", () => {
  it("downloads with the bot client and posts the bytes to Cortex", async () => {
    vi.mocked(transcribeWithCortex).mockResolvedValue({ text: "  fix the login bug  ", language: "en" });
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const downloadFile = vi.fn(async () => bytes);
    const api = { downloadFile } as unknown as SlackApi;

    const result = await transcribeSlackAudioMessage({
      api,
      source: getSlackAudioSource({ files: [audioFile] })!,
      slackSettings: undefined,
    });

    expect(downloadFile).toHaveBeenCalledWith(audioFile.url_private_download, MAX_VOICE_BYTES);
    expect(transcribeWithCortex).toHaveBeenCalledWith({
      audio: bytes,
      mimeType: "audio/mp4",
      language: undefined,
    });
    expect(result).toEqual({ promptText: "fix the login bug", userContent: "[Voice transcript] fix the login bug" });
  });

  it("passes the configured language through", async () => {
    vi.mocked(transcribeWithCortex).mockResolvedValue({ text: "നമസ്കാരം", language: "ml" });
    const api = { downloadFile: vi.fn(async () => new Uint8Array([1])) } as unknown as SlackApi;

    await transcribeSlackAudioMessage({
      api,
      source: getSlackAudioSource({ files: [audioFile] })!,
      slackSettings: { audioInput: { language: "ml" } },
    });

    expect(transcribeWithCortex).toHaveBeenCalledWith(expect.objectContaining({ language: "ml" }));
  });

  it("refuses when the setting is off, the file is too big, or nothing is heard", async () => {
    const api = { downloadFile: vi.fn(async () => new Uint8Array([1])) } as unknown as SlackApi;
    const source = getSlackAudioSource({ files: [audioFile] })!;

    await expect(
      transcribeSlackAudioMessage({ api, source, slackSettings: { audioInput: { enabled: false } } }),
    ).rejects.toThrow(/disabled/);

    await expect(
      transcribeSlackAudioMessage({
        api,
        source: { ...source, size: MAX_VOICE_BYTES + 1 },
        slackSettings: undefined,
      }),
    ).rejects.toThrow(/too large/);

    vi.mocked(transcribeWithCortex).mockResolvedValue({ text: "   ", language: "en" });
    await expect(transcribeSlackAudioMessage({ api, source, slackSettings: undefined })).rejects.toThrow(
      /could not hear/,
    );
  });

  it("fails with an actionable sentence when the download is refused", async () => {
    const api = { downloadFile: vi.fn(async () => null) } as unknown as SlackApi;
    await expect(
      transcribeSlackAudioMessage({
        api,
        source: getSlackAudioSource({ files: [audioFile] })!,
        slackSettings: undefined,
      }),
    ).rejects.toThrow(/could not fetch/);
  });
});
