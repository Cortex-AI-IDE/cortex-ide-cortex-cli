/**
 * Brute-force throttle for channel pairing codes. The code space is large,
 * but an unthrottled redeem endpoint lets anyone who knows the bot handle
 * grind codes for the code's whole lifetime. Five wrong attempts lock
 * pairing for 15 minutes; the budget resets once the lockout expires.
 */
export const MAX_PAIRING_ATTEMPTS = 5;
export const PAIRING_LOCKOUT_MS = 15 * 60 * 1000;

export interface PairingThrottle {
  failedAttempts?: number;
  /** Epoch milliseconds; 0/undefined means no lockout. */
  lockedUntil?: number;
}

/** Milliseconds left on the lockout, 0 when attempts are allowed. */
export function pairingLockRemaining(state: PairingThrottle | undefined, now: number): number {
  const until = state?.lockedUntil ?? 0;
  return until > now ? until - now : 0;
}

/** Record a wrong code; the fifth failure locks pairing for the cooldown. */
export function recordPairingFailure(
  state: PairingThrottle | undefined,
  now: number,
): { failedAttempts: number; lockedUntil: number } {
  // An expired lockout starts a fresh budget; no lockout yet keeps counting.
  const prevUntil = state?.lockedUntil ?? 0;
  const expiredLockout = prevUntil > 0 && prevUntil <= now;
  const failedAttempts = (expiredLockout ? 0 : (state?.failedAttempts ?? 0)) + 1;
  const lockedUntil = failedAttempts >= MAX_PAIRING_ATTEMPTS ? now + PAIRING_LOCKOUT_MS : prevUntil;
  return { failedAttempts, lockedUntil };
}
