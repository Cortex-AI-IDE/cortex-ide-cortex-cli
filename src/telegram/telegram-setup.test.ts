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
  const panel = await import("../ui/telegram-panel");
  return { pairing, settings, panel };
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-telegram-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.doUnmock("os");
  vi.resetModules();
  fs.rmSync(home, { recursive: true, force: true });
});

describe("pairing, in Desktop's direction", () => {
  it("shows a code here that a phone redeems once", async () => {
    const { pairing, settings } = await load();
    const code = pairing.createPairingCode({ now: 1000, validForMs: 60_000 });
    expect(code.code).toMatch(/^[A-HJ-NP-Z2-9]{8}$/);
    expect(pairing.currentPairingCode(2000)?.code).toBe(code.code);

    expect(pairing.redeemPairingCode("WRONG123", 7, 2000)).toMatchObject({ ok: false });
    expect(pairing.redeemPairingCode(code.code.toLowerCase(), 7, 2000)).toEqual({ ok: true, userId: 7 });
    expect(settings.loadUserSettings().telegram?.approvedUserIds).toEqual([7]);
    // Single use: the code is gone.
    expect(pairing.currentPairingCode(2000)).toBeNull();
    expect(pairing.redeemPairingCode(code.code, 8, 2000)).toMatchObject({ ok: false });
  });

  it("keeps a reusable code until it expires", async () => {
    const { pairing } = await load();
    const code = pairing.createPairingCode({ now: 0, validForMs: 10_000, reusable: true });
    expect(pairing.redeemPairingCode(code.code, 1, 1000)).toMatchObject({ ok: true });
    expect(pairing.redeemPairingCode(code.code, 2, 2000)).toMatchObject({ ok: true });
    expect(pairing.redeemPairingCode(code.code, 3, 20_000)).toMatchObject({ ok: false, error: /expired/ });
  });

  it("unpairs every chat but keeps the token", async () => {
    const { pairing, settings } = await load();
    settings.saveUserSettings({ telegram: { botToken: "123:abc", approvedUserIds: [1, 2] } });
    pairing.createPairingCode();
    pairing.unpairAll();
    const t = settings.loadUserSettings().telegram;
    expect(t?.approvedUserIds).toEqual([]);
    expect(t?.pairing).toBeUndefined();
    // The token is kept, but in the store rather than in the settings file.
    expect(settings.getTelegramBotToken()).toBe("123:abc");
  });

  it("a never-expiring code works years later, until Unpair closes it", async () => {
    const { pairing } = await load();
    const code = pairing.createPairingCode({ now: 0, validForMs: pairing.NEVER_EXPIRES_MS, reusable: true });
    const tenYears = 10 * 365 * 24 * 60 * 60 * 1000;
    expect(pairing.describePairingCode(code, tenYears)).toMatch(/^Never expires\./);
    expect(pairing.redeemPairingCode(code.code, 1, tenYears)).toMatchObject({ ok: true });
    pairing.unpairAll();
    expect(pairing.currentPairingCode(tenYears)).toBeNull();
    expect(pairing.redeemPairingCode(code.code, 2, tenYears)).toMatchObject({ ok: false });
  });

  it("offers 1 hour to Never expires, and flags the long ones", async () => {
    const { pairing } = await load();
    expect(pairing.PAIRING_VALIDITY_OPTIONS.map((o) => o.label)).toEqual([
      "1 hour",
      "24 hours",
      "7 days",
      "30 days",
      "365 days",
      "Never expires",
    ]);
    expect(pairing.isLongLived(7 * 24 * 60 * 60 * 1000)).toBe(false);
    expect(pairing.isLongLived(30 * 24 * 60 * 60 * 1000)).toBe(true);
    expect(pairing.isLongLived(pairing.NEVER_EXPIRES_MS)).toBe(true);
  });

  it("recognises a bare code message", async () => {
    const { pairing } = await load();
    expect(pairing.looksLikePairingCode("k7pdbrfd")).toBe(true);
    expect(pairing.looksLikePairingCode("hello there")).toBe(false);
  });
});

describe("the /telegram panel", () => {
  it("lists Desktop's sections in order", async () => {
    const { panel } = await load();
    const rows = panel.buildTelegramPanelRows({ botToken: "x" }, { state: "running", botUsername: "cortex_bot" });
    expect([...new Set(rows.map((r) => r.section))]).toEqual([
      "Bot",
      "Pairing",
      "Prompts from Telegram",
      "What to send",
      "Disconnect",
    ]);
    expect(rows[0].value).toContain("@cortex_bot · Running");
    expect(rows.find((r) => r.key === "run-started")?.disabled).toBe(true); // notifications off by default
  });

  it("turns rows into settings changes", async () => {
    const { panel, settings } = await load();
    const toggle = (key: string) => {
      const t = settings.loadUserSettings().telegram;
      settings.saveUserSettings({ telegram: { ...t, ...panel.telegramPanelPatch(key, t) } });
    };
    toggle("allow-prompts");
    toggle("notify");
    toggle("quiet");
    toggle("quiet-window");
    toggle("validity");
    const t = settings.loadUserSettings().telegram;
    expect(t?.allowPrompts).toBe(false);
    expect(settings.resolveTelegramNotifySettings(t)).toMatchObject({
      enabled: true,
      quietHours: { enabled: true, from: "23:00", to: "08:00" },
    });
    expect(t?.pairingValidForMs).toBe(7 * 24 * 60 * 60 * 1000);
    expect(panel.telegramPanelPatch("test", t)).toBeNull();
  });

  it("cycles the validity through every option and back", async () => {
    const { panel, settings } = await load();
    const seen: string[] = [];
    for (let i = 0; i < 7; i++) {
      const t = settings.loadUserSettings().telegram;
      seen.push(panel.buildTelegramPanelRows(t, null).find((r) => r.key === "validity")?.value ?? "");
      settings.saveUserSettings({ telegram: { ...t, ...panel.telegramPanelPatch("validity", t) } });
    }
    expect(seen).toEqual(["24 hours", "7 days", "30 days", "365 days", "Never expires", "1 hour", "24 hours"]);
  });

  it("describes a conflict with another program", async () => {
    const { panel } = await load();
    expect(panel.describeBridgeStatus({ state: "conflict", botUsername: "b" }, true)).toContain("another program");
    expect(panel.describeBridgeStatus(null, false)).toBe("No bot yet");
  });
});
