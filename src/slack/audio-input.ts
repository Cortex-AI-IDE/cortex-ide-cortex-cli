import path from "path";
import { MAX_VOICE_BYTES, transcribeWithCortex } from "../account/voice";
import { resolveSlackAudioInputSettings, type SlackSettings } from "../utils/settings";
import type { SlackApi } from "./api";
import type { SlackMessageEvent } from "./socket-mode";

/**
 * Slack voice notes, the same path Telegram uses:
 *
 *   Slack file (audio/*) -> download with the bot token -> POST the bytes to
 *   the Cortex server's /api/v1/proxy/chat/ (service speech_to_text) -> the
 *   server calls Deepgram or OpenRouter -> transcript comes back here -> the
 *   transcript enters the ordinary prompt path.
 *
 * Slack has no separate "voice" event: a clip is an ordinary file with an
 * `audio/*` mimetype on a `message` event with `subtype: "file_share"`.
 */

export interface SlackAudioSource {
  /** The private download URL (Slack's `url_private_download`). */
  fileId: string;
  fileName?: string;
  mimeType: string;
  size: number;
}

export interface SlackAudioTranscription {
  /** What the agent receives as the prompt. */
  promptText: string;
  /** What the TUI shows (the transcript, labelled). */
  userContent: string;
}

/** Slack names recorded voice messages `audio_message*.mp4`. */
const VOICE_FILE_NAME_RE = /(audio|voice)[_\- ]?message/i;
const AUDIO_FILETYPES = new Set(["m4a", "mp3", "ogg", "wav"]);
const CONTAINER_FILETYPES = new Set(["mp4", "webm"]);

/**
 * Whether a Slack file is a voice/audio clip.
 *
 * Slack records voice messages as MP4 files with `video/mp4`, even though
 * there is no video track (the same problem other Slack clients hit). The
 * reliable signals are an audio mimetype, `media_display_type: "audio"`, the
 * `audio_wave_samples` waveform Slack attaches, an audio filetype, or the
 * `audio_message*.mp4` name Slack uses.
 */
export function isSlackAudioFile(record: Record<string, unknown>): boolean {
  const mime = String(record.mimetype ?? "").toLowerCase();
  if (mime.startsWith("audio/")) return true;
  if (String(record.media_display_type ?? "").toLowerCase() === "audio") return true;
  if (Array.isArray(record.audio_wave_samples)) return true;
  const filetype = String(record.filetype ?? "").toLowerCase();
  if (AUDIO_FILETYPES.has(filetype)) return true;
  const name = String(record.name ?? record.title ?? "");
  return CONTAINER_FILETYPES.has(filetype) && VOICE_FILE_NAME_RE.test(name);
}

/** The server expects an audio/* content type; the bytes are audio-only. */
export function normalizeSlackAudioMime(mime: string): string {
  return mime.toLowerCase().startsWith("video/") ? `audio/${mime.slice("video/".length)}` : mime;
}

/** The first readable audio clip on the message, if any. */
export function getSlackAudioSource(event: Pick<SlackMessageEvent, "files">): SlackAudioSource | null {
  for (const file of event.files ?? []) {
    if (!file || typeof file !== "object") continue;
    const record = file as Record<string, unknown>;
    if (!isSlackAudioFile(record)) continue;
    const url = record.url_private_download;
    if (typeof url !== "string" || !url) continue;
    // External files live behind a provider link the bot token cannot read.
    if (record.mode === "external") continue;
    const size = Number(record.size ?? 0);
    return {
      fileId: url,
      fileName: typeof record.name === "string" ? record.name : undefined,
      mimeType: normalizeSlackAudioMime(String(record.mimetype ?? "audio/mp4")),
      size: Number.isFinite(size) ? size : 0,
    };
  }
  return null;
}

export function formatSlackAudioTranscript(transcript: string): string {
  return `[Voice transcript] ${transcript}`;
}

/** Download and transcribe one clip. Throws a sentence the user can act on. */
export async function transcribeSlackAudioMessage(opts: {
  api: SlackApi;
  source: SlackAudioSource;
  slackSettings: SlackSettings | undefined;
}): Promise<SlackAudioTranscription> {
  const audioSettings = resolveSlackAudioInputSettings(opts.slackSettings);
  if (!audioSettings.enabled) {
    throw new Error("Slack audio input is disabled in settings.");
  }
  if (opts.source.size > MAX_VOICE_BYTES) {
    throw new Error("That voice clip is too large. Cortex reads clips up to 10 MB.");
  }

  const audio = await opts.api.downloadFile(opts.source.fileId, MAX_VOICE_BYTES);
  if (!audio) {
    throw new Error("Cortex could not fetch that voice clip. Send it again, or type the request.");
  }

  const result = await transcribeWithCortex({
    audio,
    mimeType: opts.source.mimeType || mimeForName(opts.source.fileName),
    language: audioSettings.language || undefined,
  });
  const text = result.text.trim();
  if (!text) {
    throw new Error("Cortex could not hear any words in that voice clip. Try again closer to the microphone.");
  }

  return {
    promptText: text,
    userContent: formatSlackAudioTranscript(text),
  };
}

function mimeForName(fileName: string | undefined): string {
  switch (path.extname(fileName ?? "").toLowerCase()) {
    case ".mp3":
      return "audio/mpeg";
    case ".m4a":
    case ".mp4":
      return "audio/mp4";
    case ".wav":
      return "audio/wav";
    case ".webm":
      return "audio/webm";
    case ".ogg":
    case ".opus":
      return "audio/ogg";
    default:
      return "audio/ogg";
  }
}
