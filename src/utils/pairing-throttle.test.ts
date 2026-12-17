import { describe, expect, it } from "vitest";
import {
  MAX_PAIRING_ATTEMPTS,
  PAIRING_LOCKOUT_MS,
  pairingLockRemaining,
  recordPairingFailure,
} from "./pairing-throttle";

describe("pairing throttle", () => {
  it("allows attempts while under the limit", () => {
    let state = recordPairingFailure(undefined, 1000);
    for (let i = 1; i < MAX_PAIRING_ATTEMPTS - 1; i++) {
      expect(pairingLockRemaining(state, 1000)).toBe(0);
      state = recordPairingFailure(state, 1000);
    }
    expect(pairingLockRemaining(state, 1000)).toBe(0);
  });

  it("locks on the fifth failure and reports the remaining cooldown", () => {
    let state = recordPairingFailure(undefined, 1000);
    for (let i = 1; i < MAX_PAIRING_ATTEMPTS; i++) state = recordPairingFailure(state, 1000);

    expect(state.failedAttempts).toBe(MAX_PAIRING_ATTEMPTS);
    expect(pairingLockRemaining(state, 1000)).toBe(PAIRING_LOCKOUT_MS);
    expect(pairingLockRemaining(state, 1000 + PAIRING_LOCKOUT_MS - 1)).toBe(1);
    expect(pairingLockRemaining(state, 1000 + PAIRING_LOCKOUT_MS)).toBe(0);
  });

  it("starts a fresh budget once the lockout expires", () => {
    let state = recordPairingFailure(undefined, 1000);
    for (let i = 1; i < MAX_PAIRING_ATTEMPTS; i++) state = recordPairingFailure(state, 1000);

    const afterExpiry = recordPairingFailure(state, 1000 + PAIRING_LOCKOUT_MS + 1);
    expect(afterExpiry.failedAttempts).toBe(1);
    expect(pairingLockRemaining(afterExpiry, 1000 + PAIRING_LOCKOUT_MS + 1)).toBe(0);
  });
});
