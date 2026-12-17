import { DEFAULT_PAIRING_VALIDITY_MS, generatePairingCode, NEVER, NEVER_EXPIRES_MS } from "../utils/channel-pairing";
import { pairingLockRemaining, recordPairingFailure } from "../utils/pairing-throttle";
import { loadUserSettings, saveUserSettings, type TelegramPairingCode } from "../utils/settings";

export {
  DEFAULT_PAIRING_VALIDITY_MS,
  describePairingCode,
  generatePairingCode,
  isLongLived,
  LONG_LIVED_MS,
  looksLikePairingCode,
  NEVER_EXPIRES_MS,
  PAIRING_VALIDITY_OPTIONS,
} from "../utils/channel-pairing";

/**
 * Pairing, in Cortex Desktop's direction: the computer shows a code, and the
 * phone sends `/pair CODE` to the bot. The code lives in user settings, so a
 * TUI restart or the headless bridge (a separate process) sees the same one.
 */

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
