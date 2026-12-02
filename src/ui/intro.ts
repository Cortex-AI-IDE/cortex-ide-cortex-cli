import type { ProviderId } from "../providers/registry";

/** Main name shown on the startup screen. */
export const INTRO_TITLE = "CORTEX CLI";

/** Brand tagline shown directly under the main name. */
export const INTRO_TAGLINE = "Think Limitless. Build Beyond.";

/**
 * The single glyph in front of the wordmark on the home screen (draft C,
 * "Wordmark only"): no ASCII art, so nothing can blur in any font.
 */
export const INTRO_MARK = "\u2B22";

/**
 * Letter-spaced display form of the name on the home screen. The tracking
 * carries the emphasis that the old inverted badge used to carry, without
 * putting a solid block on the screen.
 */
export const INTRO_WORDMARK = "C O R T E X";

/** Shown under the tagline while no provider key has been saved yet. */
export const INTRO_SETUP_HINT = "Setup needed: add an API key to start chatting";

/**
 * Shortcuts advertised on the startup screen. They only appear before a key
 * exists, so the first run reads as an intro plus a short setup list instead
 * of dropping the user straight into a key prompt.
 */
export const INTRO_SHORTCUTS: ReadonlyArray<{ command: string; label: string }> = [
  { command: "/key", label: "add key" },
  { command: "/provider", label: "switch" },
  { command: "/models", label: "model" },
  { command: "/help", label: "commands" },
];

/** Per-provider input hints shown in the API key field. */
export const API_KEY_PLACEHOLDERS: Record<ProviderId, string> = {
  xai: "xai-...",
  openai: "sk-...",
  anthropic: "sk-ant-...",
  openrouter: "sk-or-v1-...",
  google: "AIza...",
  deepseek: "sk-...",
  qwen: "sk-...",
  mimo: "sk-...",
  custom: "key (blank is ok for local endpoints)",
  dynamic: "provider key",
};
