import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

let home = "";
let sharedHome = "";

async function loadSettings() {
  vi.resetModules();
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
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
