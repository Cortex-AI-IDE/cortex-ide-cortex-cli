import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-slack-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("os");
  vi.resetModules();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("Slack pairing", () => {
  it("locks out after repeated wrong codes, even for the right code", async () => {
    const { pairing } = await load();
    const code = pairing.createPairingCode({ now: 1000, validForMs: 60 * 60_000 });

    for (let i = 0; i < 5; i++) {
      expect(pairing.redeemPairingCode("WRONG123", "U1", "D1", 2000 + i)).toMatchObject({ ok: false });
    }

    const locked = pairing.redeemPairingCode(code.code, "U1", "D1", 3000);
    expect(locked.ok).toBe(false);
    if (!locked.ok) expect(locked.error).toMatch(/too many pairing attempts/i);
  });

  it("shows a code here that a Slack user redeems once and remembers the DM", async () => {
    const { pairing, settings } = await load();
    const code = pairing.createPairingCode({ now: 1000, validForMs: 60_000 });
    expect(code.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(pairing.currentPairingCode(2000)?.code).toBe(code.code);

    expect(pairing.redeemPairingCode("WRONG123", "U1", "D1", 2000)).toMatchObject({ ok: false });
    expect(pairing.redeemPairingCode(code.code.toLowerCase(), "U1", "D1", 2000)).toEqual({
      ok: true,
      userId: "U1",
      channelId: "D1",
    });

    const saved = settings.loadUserSettings().slack;
    expect(saved?.approvedUserIds).toEqual(["U1"]);
    expect(saved?.dmByUserId).toEqual({ U1: "D1" });
    // Single use: the code is gone.
    expect(pairing.currentPairingCode(2000)).toBeNull();
    expect(pairing.redeemPairingCode(code.code, "U2", "D2", 2000)).toMatchObject({ ok: false });
  });

  it("keeps a reusable code until it expires", async () => {
    const { pairing } = await load();
    const code = pairing.createPairingCode({ now: 0, validForMs: 10_000, reusable: true });
    expect(pairing.redeemPairingCode(code.code, "U1", "D1", 1000)).toMatchObject({ ok: true });
    expect(pairing.redeemPairingCode(code.code, "U2", "D2", 2000)).toMatchObject({ ok: true });
    expect(pairing.redeemPairingCode(code.code, "U3", "D3", 20_000)).toMatchObject({
      ok: false,
      error: /expired/,
    });
  });

  it("unpairs every user but keeps both tokens", async () => {
    const { pairing, settings } = await load();
    settings.saveUserSettings({
      slack: {
        botToken: "xoxb-token",
        appToken: "xapp-token",
        approvedUserIds: ["U1", "U2"],
        dmByUserId: { U1: "D1", U2: "D2" },
      },
    });
    pairing.createPairingCode();
    pairing.unpairAll();

    const saved = settings.loadUserSettings().slack;
    expect(saved?.approvedUserIds).toEqual([]);
    expect(saved?.dmByUserId).toEqual({});
    expect(saved?.pairing).toBeUndefined();
    // Both tokens are kept, but in the store rather than in the settings file.
    expect(settings.getSlackBotToken()).toBe("xoxb-token");
    expect(settings.getSlackAppToken()).toBe("xapp-token");
  });

  it("recognises only an eight-character code as a bare pairing attempt", async () => {
    const { pairing } = await load();
    expect(pairing.looksLikePairingCode("ABCD2345")).toBe(true);
    expect(pairing.looksLikePairingCode("abcd2345")).toBe(true);
    expect(pairing.looksLikePairingCode("ABCD234")).toBe(false);
    expect(pairing.looksLikePairingCode("pair ABCD2345")).toBe(false);
  });

  it("describes expiry in words", async () => {
    const { pairing } = await load();
    const code = pairing.createPairingCode({ now: 0, validForMs: 24 * 60 * 60 * 1000 });
    expect(pairing.describePairingCode(code, 0)).toContain("Valid for 24 hours");
    expect(pairing.describePairingCode(code, 0)).toContain("Works once");
  });
});
