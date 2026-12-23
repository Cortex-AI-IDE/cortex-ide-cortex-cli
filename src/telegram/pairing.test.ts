import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_PAIRING_ATTEMPTS, PAIRING_LOCKOUT_MS } from "../utils/pairing-throttle";

let home = "";

async function load() {
  vi.resetModules();
  vi.doMock("os", async () => {
    const actual = await vi.importActual<typeof import("os")>("os");
    return { ...actual, default: { ...actual, homedir: () => home }, homedir: () => home };
  });
  const pairing = await import("./pairing");
  const settings = await import("../utils/settings");
  return { pairing, settings };
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-telegram-pair-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("os");
  vi.resetModules();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("Telegram pairing throttle", () => {
  it("locks out after repeated wrong codes, even for the right code", async () => {
    const { pairing } = await load();
    const code = pairing.createPairingCode({ now: 1000, validForMs: 60 * 60_000 });

    for (let i = 0; i < MAX_PAIRING_ATTEMPTS; i++) {
      expect(pairing.redeemPairingCode("WRONG123", 42, 2000 + i)).toMatchObject({ ok: false });
    }

    const locked = pairing.redeemPairingCode(code.code, 42, 3000);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error).toMatch(/too many pairing attempts/i);
  });

  it("allows the right code again once the lockout expires", async () => {
    const { pairing } = await load();
    const code = pairing.createPairingCode({ now: 1000, validForMs: 60 * 60_000 });

    for (let i = 0; i < MAX_PAIRING_ATTEMPTS; i++) pairing.redeemPairingCode("WRONG123", 42, 2000);

    const later = 2000 + PAIRING_LOCKOUT_MS + 1;
    expect(pairing.redeemPairingCode(code.code, 42, later)).toEqual({ ok: true, userId: 42 });
  });

  it("a successful pairing clears the failure counter", async () => {
    const { pairing, settings } = await load();
    const code = pairing.createPairingCode({ now: 1000, validForMs: 60 * 60_000, reusable: true });

    pairing.redeemPairingCode("WRONG123", 42, 2000);
    expect(pairing.redeemPairingCode(code.code, 42, 3000)).toEqual({ ok: true, userId: 42 });

    const saved = settings.loadUserSettings().telegram?.pairing;
    expect(saved?.failedAttempts ?? 0).toBe(0);
    expect(saved?.lockedUntil ?? 0).toBe(0);
  });
});
