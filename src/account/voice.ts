import type { CortexUser } from "./auth-store";
import { CortexApiError, cortexRequest, getLicenseKey, getMe, NotSignedInError } from "./client";

/**
 * Speech to text through the Cortex server, as Desktop's voice input does
 * (src/core/voice_input.py): the audio goes to /api/v1/proxy/chat/ with the
 * plan's licence key, and the server picks the engine. English goes to
 * Deepgram, Malayalam and the other voice languages (and "auto") to
 * OpenRouter's transcriber. It works with any chat provider; it needs a
 * signed-in account with an active plan.
 */

/** The server's limit for one recording. */
export const MAX_VOICE_BYTES = 10 * 1024 * 1024;

export const NO_PLAN_MESSAGE = "Voice notes need an active Cortex plan. See https://cortex-ide.app/pricing";

/**
 * The language to ask for: a configured one wins; otherwise the languages
 * chosen on the website's Voice input page decide (one -> that one, several
 * -> "auto", none -> English).
 */
export function chooseVoiceLanguage(configured: string | undefined, user: CortexUser | null | undefined): string {
  const set = configured?.trim().toLowerCase();
  if (set) return set;
  const codes = (user?.voice_languages ?? []).map((l) => l.code).filter(Boolean);
  if (codes.length === 1) return codes[0];
  if (codes.length > 1) return "auto";
  return "en";
}

export interface CortexTranscription {
  text: string;
  language: string;
}

export async function transcribeWithCortex(opts: {
  audio: Uint8Array;
  mimeType?: string;
  /** A configured language code; leave out to follow the account's voice languages. */
  language?: string;
}): Promise<CortexTranscription> {
  if (opts.audio.byteLength > MAX_VOICE_BYTES) {
    throw new Error("Voice note too large (10 MB limit).");
  }
  let licenseKey: string;
  let user: CortexUser | null = null;
  try {
    [licenseKey, user] = await Promise.all([getLicenseKey(), opts.language ? Promise.resolve(null) : getMe()]);
  } catch (err) {
    if (err instanceof NotSignedInError) {
      throw new NotSignedInError(
        "Voice notes need a Cortex account. Run `cortex login` on the computer running the bot.",
      );
    }
    throw err;
  }
  if (!licenseKey) throw new Error(NO_PLAN_MESSAGE);

  const language = chooseVoiceLanguage(opts.language, user);
  let data: Record<string, unknown>;
  try {
    data = await cortexRequest("POST", "/api/v1/proxy/chat/", {
      license_key: licenseKey,
      service: "speech_to_text",
      audio_b64: Buffer.from(opts.audio).toString("base64"),
      mimetype: opts.mimeType || "audio/ogg",
      keyterms: [],
      language,
    });
  } catch (err) {
    if (err instanceof CortexApiError && err.code === "INVALID_LICENSE") throw new Error(NO_PLAN_MESSAGE);
    throw err;
  }
  const payload = (data.data ?? {}) as Record<string, unknown>;
  const text = typeof payload.text === "string" ? payload.text.trim() : "";
  return { text, language };
}
