/**
 * Shared pairing-code mechanics for the Telegram and Slack bridges. The
 * channel modules keep their own persistence (approved ids, DM channels)
 * and re-export these so callers see one API per channel.
 */
import { randomInt } from "node:crypto";

// No 0/O or 1/I: the code is read off one screen and typed on another.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

const DAY_MS = 24 * 60 * 60 * 1000;

/** `validForMs` meaning "no expiry": the code works until a new one replaces it or Unpair closes it. */
export const NEVER_EXPIRES_MS = 0;
/** Stored as the expiry of a code that never expires (JSON has no Infinity). */
export const NEVER = Number.MAX_SAFE_INTEGER;

export const PAIRING_VALIDITY_OPTIONS: ReadonlyArray<{ label: string; ms: number }> = [
  { label: "1 hour", ms: 60 * 60 * 1000 },
  { label: "24 hours", ms: DAY_MS },
  { label: "7 days", ms: 7 * DAY_MS },
  { label: "30 days", ms: 30 * DAY_MS },
  { label: "365 days", ms: 365 * DAY_MS },
  { label: "Never expires", ms: NEVER_EXPIRES_MS },
];

/** Codes valid longer than this get a warning in the panel. */
export const LONG_LIVED_MS = 7 * DAY_MS;

export function isLongLived(validForMs: number): boolean {
  return validForMs === NEVER_EXPIRES_MS || validForMs > LONG_LIVED_MS;
}

export const DEFAULT_PAIRING_VALIDITY_MS = PAIRING_VALIDITY_OPTIONS[1].ms;

export function generatePairingCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** A message that is nothing but a code, for people who drop the /pair (or pair) part. */
export function looksLikePairingCode(text: string): boolean {
  return new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(text.trim().toUpperCase());
}

/**
 * "Valid for 24 hours. Works once." for the panel and the startup line.
 * `noun` is "device" for Telegram and "user" for Slack.
 */
export function describePairingCode(
  pairing: { expiresAt: number; reusable: boolean },
  now = Date.now(),
  noun = "device",
): string {
  const uses = pairing.reusable ? `Works for every ${noun} until it expires or you unpair.` : "Works once.";
  if (pairing.expiresAt >= NEVER)
    return `Never expires. ${pairing.reusable ? `Works for every ${noun} until you make a new code or unpair.` : uses}`;
  const left = Math.max(0, pairing.expiresAt - now);
  const hours = Math.round(left / 3_600_000);
  const span =
    hours >= 48
      ? `${Math.round(hours / 24)} days`
      : hours >= 1
        ? `${hours} hours`
        : `${Math.max(1, Math.round(left / 60_000))} minutes`;
  return `Valid for ${span}. ${uses}`;
}
