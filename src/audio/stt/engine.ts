import type { TelegramSettings } from "../../utils/settings";
import { getApiKey, getBaseURL, getProviderId, resolveTelegramAudioInputSettings } from "../../utils/settings";
import { XaiSttEngine, type XaiSttTranscriptionResult } from "./xai-stt";

export interface AudioTranscriptionInput {
  audioPath: string;
  fileName?: string;
  mimeType?: string;
}

export type AudioTranscriptionResult = XaiSttTranscriptionResult;

export interface AudioTranscriptionEngine {
  transcribe(input: AudioTranscriptionInput): Promise<AudioTranscriptionResult>;
}

export function createTelegramAudioInputEngine(
  telegramSettings: TelegramSettings | undefined,
): AudioTranscriptionEngine {
  if (getProviderId() !== "xai") {
    throw new Error("Telegram voice transcription requires the xai provider (xAI speech-to-text).");
  }
  const resolved = resolveTelegramAudioInputSettings(telegramSettings);
  const apiKey = getApiKey();
  if (!apiKey) {
    throw new Error("xAI speech-to-text requires an xAI API key. Set XAI_API_KEY or add it with /provider.");
  }

  return new XaiSttEngine({
    apiKey,
    baseURL: getBaseURL(),
    language: resolved.language,
  });
}
