import { randomInt } from "node:crypto";
import { pairingLockRemaining, recordPairingFailure } from "../utils/pairing-throttle";
import { loadUserSettings, saveUserSettings, type TelegramPairingCode } from "../utils/settings";

/**
 * Pairing, in Cortex Desktop's direction: the computer shows a code, and the
 * phone sends `/pair CODE` to the bot. The code lives in user settings, so a
 * TUI restart or the headless bridge (a separate process) sees the same one.
 */

// No 0/O or 1/I: the code is read off one screen and typed on another.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

const DAY_MS = 24 * 60 * 60 * 1000;

/** `validForMs` meaning "no expiry": the code works until a new one replaces it or Unpair closes it. */
export const NEVER_EXPIRES_MS = 0;
/** Stored as the expiry of a code that never expires (JSON has no Infinity). */
const NEVER = Number.MAX_SAFE_INTEGER;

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

/** Make a new code (replacing any open one) and save it. */
export function createPairingCode(
  options: { validForMs?: number; reusable?: boolean; now?: number } = {},
): TelegramPairingCode {
  const pairing: TelegramPairingCode = {
    code: generatePairingCode(),
    expiresAt:
      (options.validForMs ?? DEFAULT_PAIRING_VALIDITY_MS) === NEVER_EXPIRES_MS
        ? NEVER
        : (options.now ?? Date.now()) + (options.validForMs ?? DEFAULT_PAIRING_VALIDITY_MS),
    reusable: options.reusable === true,
  };
  const settings = loadUserSettings();
  saveUserSettings({ telegram: { ...settings.telegram, pairing } });
  return pairing;
}

/** The open code, or null when there is none or it has expired. */
export function currentPairingCode(now = Date.now()): TelegramPairingCode | null {
  const pairing = loadUserSettings().telegram?.pairing;
  if (!pairing?.code || pairing.expiresAt <= now) return null;
  return pairing;
}

export function cancelPairingCode(): void {
  const settings = loadUserSettings();
  saveUserSettings({ telegram: { ...settings.telegram, pairing: undefined } });
}

export type RedeemResult = { ok: true; userId: number } | { ok: false; error: string };

/**
 * A phone sent `code`. On a match the sender joins the approved chats; a
 * single-use code is then closed.
 */
export function redeemPairingCode(code: string, userId: number, now = Date.now()): RedeemResult {
  const settings = loadUserSettings();
  const pairing = settings.telegram?.pairing;
  const given = code.trim().toUpperCase();
  if (!pairing?.code || !given) {
    return { ok: false, error: "No pairing code is open. In Cortex CLI open /telegram and choose Show pairing code." };
  }
  if (pairing.expiresAt <= now) {
    return { ok: false, error: "That code has expired. Show a new one in Cortex CLI (/telegram)." };
  }
  const lockMs = pairingLockRemaining(pairing, now);
  if (lockMs > 0) {
    return {
      ok: false,
      error: `Too many pairing attempts. Try again in ${Math.ceil(lockMs / 60_000)} minutes.`,
    };
  }
  if (given !== pairing.code) {
    const throttle = recordPairingFailure(pairing, now);
    saveUserSettings({ telegram: { ...settings.telegram, pairing: { ...pairing, ...throttle } } });
    return { ok: false, error: "That code does not match. Check the code shown in Cortex CLI (/telegram)." };
  }
  const approved = new Set(settings.telegram?.approvedUserIds ?? []);
  approved.add(userId);
  saveUserSettings({
    telegram: {
      ...settings.telegram,
      approvedUserIds: [...approved],
      pairing: pairing.reusable ? { ...pairing, failedAttempts: 0, lockedUntil: 0 } : undefined,
    },
  });
  return { ok: true, userId };
}

/** Forget every paired chat and close the open code. The bot token is kept. */
export function unpairAll(): void {
  const settings = loadUserSettings();
  saveUserSettings({
    telegram: { ...settings.telegram, approvedUserIds: [], pairing: undefined },
  });
}

/** A message that is nothing but a code, for phones that drop the /pair part. */
export function looksLikePairingCode(text: string): boolean {
  return new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(text.trim().toUpperCase());
}

/** "Valid for 24 hours. Works once." for the panel and the startup line. */
export function describePairingCode(pairing: TelegramPairingCode, now = Date.now()): string {
  const uses = pairing.reusable ? "Works for every device until it expires or you unpair." : "Works once.";
  if (pairing.expiresAt >= NEVER)
    return `Never expires. ${pairing.reusable ? "Works for every device until you make a new code or unpair." : uses}`;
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
