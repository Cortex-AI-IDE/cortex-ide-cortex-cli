import { randomInt } from "node:crypto";
import { pairingLockRemaining, recordPairingFailure } from "../utils/pairing-throttle";
import { loadUserSettings, type SlackPairingCode, saveUserSettings } from "../utils/settings";

/**
 * Pairing, in Desktop's direction: the computer shows a code and the Slack
 * user sends `pair CODE` in a direct message to the app. Slack reserves a
 * leading `/` for its own commands, so the bare form is the one people type;
 * `/pair CODE` works too.
 *
 * The code and the approved users live in user settings, so the TUI and the
 * headless `slack-bridge` (separate processes) see the same pairing.
 */

// No 0/O or 1/I: the code is read off one screen and typed on another.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const CODE_LENGTH = 8;

const DAY_MS = 24 * 60 * 60 * 1000;

/** `validForMs` meaning "no expiry". */
export const NEVER_EXPIRES_MS = 0;
const NEVER = Number.MAX_SAFE_INTEGER;

export const PAIRING_VALIDITY_OPTIONS: ReadonlyArray<{ label: string; ms: number }> = [
  { label: "1 hour", ms: 60 * 60 * 1000 },
  { label: "24 hours", ms: DAY_MS },
  { label: "7 days", ms: 7 * DAY_MS },
  { label: "30 days", ms: 30 * DAY_MS },
  { label: "365 days", ms: 365 * DAY_MS },
  { label: "Never expires", ms: NEVER_EXPIRES_MS },
];

export const LONG_LIVED_MS = 7 * DAY_MS;
export const DEFAULT_PAIRING_VALIDITY_MS = PAIRING_VALIDITY_OPTIONS[1].ms;

export function isLongLived(validForMs: number): boolean {
  return validForMs === NEVER_EXPIRES_MS || validForMs > LONG_LIVED_MS;
}

export function generatePairingCode(): string {
  let code = "";
  for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
  return code;
}

/** Make a new code (replacing any open one) and save it. */
export function createPairingCode(
  options: { validForMs?: number; reusable?: boolean; now?: number } = {},
): SlackPairingCode {
  const validForMs = options.validForMs ?? DEFAULT_PAIRING_VALIDITY_MS;
  const pairing: SlackPairingCode = {
    code: generatePairingCode(),
    expiresAt: validForMs === NEVER_EXPIRES_MS ? NEVER : (options.now ?? Date.now()) + validForMs,
    reusable: options.reusable === true,
  };
  const settings = loadUserSettings();
  saveUserSettings({ slack: { ...settings.slack, pairing } });
  return pairing;
}

/** The open code, or null when there is none or it has expired. */
export function currentPairingCode(now = Date.now()): SlackPairingCode | null {
  const pairing = loadUserSettings().slack?.pairing;
  if (!pairing?.code || pairing.expiresAt <= now) return null;
  return pairing;
}

export function cancelPairingCode(): void {
  const settings = loadUserSettings();
  saveUserSettings({ slack: { ...settings.slack, pairing: undefined } });
}

export type RedeemResult = { ok: true; userId: string; channelId: string } | { ok: false; error: string };

/**
 * A Slack user sent `pair CODE` in a DM. On a match the user and that DM
 * channel join the approved list; a single-use code is then closed.
 */
export function redeemPairingCode(code: string, userId: string, channelId: string, now = Date.now()): RedeemResult {
  const settings = loadUserSettings();
  const pairing = settings.slack?.pairing;
  const given = code.trim().toUpperCase();
  if (!pairing?.code || !given) {
    return {
      ok: false,
      error: "No pairing code is open. In Cortex CLI open /slack and choose Show pairing code.",
    };
  }
  if (pairing.expiresAt <= now) {
    return { ok: false, error: "That code has expired. Show a new one in Cortex CLI (/slack)." };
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
    saveUserSettings({ slack: { ...settings.slack, pairing: { ...pairing, ...throttle } } });
    return { ok: false, error: "That code does not match. Check the code shown in Cortex CLI (/slack)." };
  }

  const approved = new Set(settings.slack?.approvedUserIds ?? []);
  approved.add(userId);
  saveUserSettings({
    slack: {
      ...settings.slack,
      approvedUserIds: [...approved],
      dmByUserId: { ...settings.slack?.dmByUserId, [userId]: channelId },
      pairing: pairing.reusable ? { ...pairing, failedAttempts: 0, lockedUntil: 0 } : undefined,
    },
  });
  return { ok: true, userId, channelId };
}

/** Forget every paired user and close the open code. Tokens are kept. */
export function unpairAll(): void {
  const settings = loadUserSettings();
  saveUserSettings({
    slack: {
      ...settings.slack,
      approvedUserIds: [],
      dmByUserId: {},
      pairing: undefined,
    },
  });
}

/** Remember the DM channel for a user, so terminal-run reports have somewhere to go. */
export function rememberDmChannel(userId: string, channelId: string): void {
  const settings = loadUserSettings();
  if (settings.slack?.dmByUserId?.[userId] === channelId) return;
  saveUserSettings({
    slack: {
      ...settings.slack,
      dmByUserId: { ...settings.slack?.dmByUserId, [userId]: channelId },
    },
  });
}

/** A message that is nothing but a code, for people who drop the `pair` part. */
export function looksLikePairingCode(text: string): boolean {
  return new RegExp(`^[${ALPHABET}]{${CODE_LENGTH}}$`).test(text.trim().toUpperCase());
}

/** "Valid for 24 hours. Works once." for the panel and the startup line. */
export function describePairingCode(pairing: SlackPairingCode, now = Date.now()): string {
  const uses = pairing.reusable ? "Works for every user until it expires or you unpair." : "Works once.";
  if (pairing.expiresAt >= NEVER)
    return `Never expires. ${pairing.reusable ? "Works for every user until you make a new code or unpair." : uses}`;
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
