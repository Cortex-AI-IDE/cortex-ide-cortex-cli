import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let home = "";
let sharedHome = "";

async function loadSettings() {
  vi.resetModules();
  vi.stubEnv("HOME", home);
  vi.stubEnv("CORTEX_HOME", sharedHome);
  vi.stubEnv("CORTEX_DISABLE_KEYRING", "1");
  return import("./settings");
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-home-"));
  sharedHome = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-shared-"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(sharedHome, { recursive: true, force: true });
});

function legacyPath(): string {
  return path.join(home, ".cortex", "cli", "user-settings.json");
}

describe("CLI shared settings", () => {
  it("migrates the legacy remote sections and tokens into the shared files", async () => {
    fs.mkdirSync(path.dirname(legacyPath()), { recursive: true });
    fs.writeFileSync(
      legacyPath(),
      JSON.stringify({
        telegram: { botToken: "123456:AA-token", approvedUserIds: [42], allowPrompts: true },
        slack: {
          botToken: "xoxb-token",
          appToken: "xapp-token",
          approvedUserIds: ["U1"],
          dmByUserId: { U1: "D1" },
        },
      }),
    );

    const settings = await loadSettings();
    settings.loadUserSettings();

    const remote = JSON.parse(fs.readFileSync(path.join(sharedHome, "remote.json"), "utf-8"));
    expect(remote.telegram).toMatchObject({ approvedUserIds: [42], primaryChatId: "42", allowPrompts: true });
    expect(remote.telegram.botToken).toBeUndefined();
    expect(remote.slack).toMatchObject({ approvedUserIds: ["U1"], primaryChatId: "D1" });

    const secrets = JSON.parse(fs.readFileSync(path.join(sharedHome, "secrets.json"), "utf-8"));
    expect(secrets.telegram.botToken).toBe("123456:AA-token");
    expect(secrets.slack).toMatchObject({ botToken: "xoxb-token", appToken: "xapp-token" });
    expect(settings.getTelegramBotToken()).toBe("123456:AA-token");
    expect(settings.getSlackAppToken()).toBe("xapp-token");
  });

  it("writes a CLI change into the shared store (so Desktop sees it)", async () => {
    const settings = await loadSettings();
    settings.saveUserSettings({ slack: { approvedUserIds: ["U9"], dmByUserId: { U9: "D9" } } });

    const remote = JSON.parse(fs.readFileSync(path.join(sharedHome, "remote.json"), "utf-8"));
    expect(remote.slack.approvedUserIds).toEqual(["U9"]);
    expect(remote.slack.dmByUserId).toEqual({ U9: "D9" });
    expect(remote.slack.primaryChatId).toBe("D9");
  });

  it("splits a token into secrets.json, never remote.json", async () => {
    const settings = await loadSettings();
    settings.saveUserSettings({ telegram: { botToken: "123456:NEW-token" } });

    const remote = JSON.parse(fs.readFileSync(path.join(sharedHome, "remote.json"), "utf-8"));
    const secrets = JSON.parse(fs.readFileSync(path.join(sharedHome, "secrets.json"), "utf-8"));
    expect(remote.telegram?.botToken).toBeUndefined();
    expect(secrets.telegram.botToken).toBe("123456:NEW-token");
  });
});

it("reads a provider key written by Desktop and mirrors a saved one", async () => {
  fs.writeFileSync(
    path.join(sharedHome, "secrets.json"),
    JSON.stringify({ version: 1, providers: { openai: "sk-from-desktop" } }),
  );
  const settings = await loadSettings();
  expect(settings.getProviderApiKey("openai")).toBe("sk-from-desktop");

  settings.saveProviderApiKey("deepseek", "sk-from-cli");
  const secrets = JSON.parse(fs.readFileSync(path.join(sharedHome, "secrets.json"), "utf-8"));
  expect(secrets.providers.deepseek).toBe("sk-from-cli");
});

/**
 * The key used to be written twice: into the OS store and into the plaintext
 * `user-settings.json`. Rotating it with `/key` replaced the store entry and
 * left the old key readable in the settings file, which is the leak this
 * covers.
 */
describe("provider keys live in the OS store only", () => {
  function readLegacy(): Record<string, unknown> {
    return JSON.parse(fs.readFileSync(legacyPath(), "utf-8"));
  }

  it("saves a key without writing it into the settings file", async () => {
    const settings = await loadSettings();
    settings.saveProviderApiKey("openai", "sk-brand-new-key");

    const secrets = JSON.parse(fs.readFileSync(path.join(sharedHome, "secrets.json"), "utf-8"));
    expect(secrets.providers.openai).toBe("sk-brand-new-key");

    const legacy = fs.existsSync(legacyPath()) ? readLegacy() : {};
    expect(JSON.stringify(legacy)).not.toContain("sk-brand-new-key");
    expect(settings.getProviderApiKey("openai")).toBe("sk-brand-new-key");
  });

  it("keeps the non-secret fields of a provider entry", async () => {
    fs.mkdirSync(path.dirname(legacyPath()), { recursive: true });
    fs.writeFileSync(
      legacyPath(),
      JSON.stringify({ providers: { openai: { apiKey: "sk-old-key-1234", model: "gpt-5.4" } } }),
    );

    const settings = await loadSettings();
    expect(settings.getProviderApiKey("openai")).toBe("sk-old-key-1234");

    const entry = (readLegacy().providers as Record<string, Record<string, unknown>>).openai;
    expect(entry.apiKey).toBeUndefined();
    expect(entry.model).toBe("gpt-5.4");
  });

  it("adopts a key an older build left in the settings file and deletes the copy", async () => {
    fs.mkdirSync(path.dirname(legacyPath()), { recursive: true });
    fs.writeFileSync(legacyPath(), JSON.stringify({ providers: { deepseek: { apiKey: "sk-legacy-key-99" } } }));

    const settings = await loadSettings();
    expect(settings.getProviderApiKey("deepseek")).toBe("sk-legacy-key-99");

    const secrets = JSON.parse(fs.readFileSync(path.join(sharedHome, "secrets.json"), "utf-8"));
    expect(secrets.providers.deepseek).toBe("sk-legacy-key-99");
    expect(JSON.stringify(readLegacy())).not.toContain("sk-legacy-key-99");
  });

  it("stores a server-defined provider key under dyn_<slug>", async () => {
    const settings = await loadSettings();
    settings.saveDynamicKey("mimo", "dyn-key-123456");

    const secrets = JSON.parse(fs.readFileSync(path.join(sharedHome, "secrets.json"), "utf-8"));
    expect(secrets.providers.dyn_mimo).toBe("dyn-key-123456");
    expect(settings.getDynamicKey("mimo")).toBe("dyn-key-123456");
    if (fs.existsSync(legacyPath())) expect(JSON.stringify(readLegacy())).not.toContain("dyn-key-123456");
  });
});
