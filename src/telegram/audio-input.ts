import path from "path";
import { transcribeWithCortex } from "../account/voice";
import type { TelegramSettings } from "../utils/settings";
import { resolveTelegramAudioInputSettings } from "../utils/settings";

export interface TelegramAudioSource {
  kind: "voice" | "audio";
  fileId: string;
  fileName?: string;
  mimeType?: string;
}

export interface TelegramFileApi {
  getFile(fileId: string): Promise<{ file_path?: string }>;
}

export interface TelegramAudioTranscription {
  promptText: string;
  userContent: string;
}

export function getTelegramAudioSource(message: {
  voice?: { file_id: string; mime_type?: string };
  audio?: { file_id: string; file_name?: string; mime_type?: string };
}): TelegramAudioSource | null {
  if (message.voice) {
    return {
      kind: "voice",
      fileId: message.voice.file_id,
      mimeType: message.voice.mime_type,
    };
  }

  if (message.audio) {
    return {
      kind: "audio",
      fileId: message.audio.file_id,
      fileName: message.audio.file_name,
      mimeType: message.audio.mime_type,
    };
  }

  return null;
}

export function formatTelegramAudioTranscript(kind: TelegramAudioSource["kind"], transcript: string): string {
  const label = kind === "voice" ? "Voice" : "Audio";
  return `[${label} transcript] ${transcript}`;
}

export async function transcribeTelegramAudioMessage(opts: {
  api: TelegramFileApi;
  token: string;
  source: TelegramAudioSource;
  telegramSettings: TelegramSettings | undefined;
}): Promise<TelegramAudioTranscription> {
  const audioSettings = resolveTelegramAudioInputSettings(opts.telegramSettings);
  if (!audioSettings.enabled) {
    throw new Error("Telegram audio input is disabled in settings.");
  }

  const file = await opts.api.getFile(opts.source.fileId);
  if (!file.file_path) {
    throw new Error("Telegram did not return a downloadable file path for this audio message.");
  }

  const response = await fetch(`https://api.telegram.org/file/bot${opts.token}/${file.file_path}`);
  if (!response.ok) {
    throw new Error(`Telegram audio download failed: ${response.status} ${response.statusText}`);
  }
  const audio = new Uint8Array(await response.arrayBuffer());

  // The Cortex server transcribes it, as it does for Desktop: any chat
  // provider, Malayalam and the other voice languages included.
  const extension = inferTelegramAudioExtension(opts.source, file.file_path);
  const result = await transcribeWithCortex({
    audio,
    mimeType: opts.source.mimeType || mimeForExtension(extension),
    language: audioSettings.language || undefined,
  });
  if (!result.text) {
    throw new Error("No words were heard in that voice note.");
  }

  return {
    promptText: result.text,
    userContent: formatTelegramAudioTranscript(opts.source.kind, result.text),
  };
}

function mimeForExtension(extension: string): string {
  switch (extension.toLowerCase()) {
    case ".mp3":
      return "audio/mpeg";
    case ".m4a":
    case ".mp4":
      return "audio/mp4";
    case ".wav":
      return "audio/wav";
    case ".webm":
      return "audio/webm";
    default:
      return "audio/ogg";
  }
}

function inferTelegramAudioExtension(source: TelegramAudioSource, filePath?: string): string {
  const fromPath = filePath ? path.extname(filePath) : "";
  if (fromPath) return fromPath;

  const fromName = source.fileName ? path.extname(source.fileName) : "";
  if (fromName) return fromName;

  switch ((source.mimeType || "").toLowerCase()) {
    case "audio/ogg":
      return ".ogg";
    case "audio/opus":
      return ".opus";
    case "audio/mpeg":
      return ".mp3";
    case "audio/mp4":
    case "audio/x-m4a":
      return ".m4a";
    case "audio/wav":
    case "audio/x-wav":
      return ".wav";
    default:
      return source.kind === "voice" ? ".ogg" : ".bin";
  }
}
