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

describe("shared MCP list", () => {
  it("seeds the shared file from the old array once, and never re-adds what was removed", async () => {
    fs.mkdirSync(path.dirname(legacyPath()), { recursive: true });
    const old = { id: "ctx", label: "ctx", enabled: true, transport: "stdio", command: "npx" };
    fs.writeFileSync(legacyPath(), JSON.stringify({ mcp: { servers: [old] } }));

    const settings = await loadSettings();
    expect(settings.loadMcpServers().map((s) => s.id)).toEqual(["ctx"]);

    // Desktop removes it: it rewrites mcpServers without the entry.
    const file = path.join(sharedHome, "mcp.json");
    const shared = JSON.parse(fs.readFileSync(file, "utf-8"));
    fs.writeFileSync(file, JSON.stringify({ ...shared, mcpServers: {} }));

    expect(settings.loadMcpServers()).toEqual([]);
    settings.saveMcpServers([{ ...old, id: "other", label: "other" } as never]);
    expect(Object.keys(JSON.parse(fs.readFileSync(file, "utf-8")).mcpServers)).toEqual(["other"]);
  });

  it("reads on/off from the entry, not from the cortex block Desktop leaves as it is", async () => {
    fs.writeFileSync(
      path.join(sharedHome, "mcp.json"),
      JSON.stringify({
        version: 1,
        mcpServers: { ctx: { command: "npx" } },
        cortex: { servers: { ctx: { label: "Context", enabled: false } } },
      }),
    );
    const settings = await loadSettings();
    const [server] = settings.loadMcpServers();
    expect(server.enabled).toBe(true);
    expect(server.label).toBe("Context");
  });
});

describe("pasted keys", () => {
  it("are cleaned the way Desktop cleans them", async () => {
    const settings = await loadSettings();
    expect(settings.cleanApiKey('  "sk-sp-abc\n123"\r\n')).toBe("sk-sp-abc123");
    expect(settings.cleanApiKey("'sk-abc 456'")).toBe("sk-abc456");

    settings.saveProviderApiKey("qwen", ' "sk-sp-pasted-key-1234"\n');
    expect(settings.getProviderApiKey("qwen")).toBe("sk-sp-pasted-key-1234");
  });
});

describe("Telegram and Slack choices made in Desktop", () => {
  function writeRemote(telegram: Record<string, unknown>) {
    fs.writeFileSync(path.join(sharedHome, "remote.json"), JSON.stringify({ version: 1, telegram, slack: {} }));
  }

  it("reads Desktop's names before the CLI's own", async () => {
    writeRemote({
      enabled: false,
      events: { started: false, finished: true, failed: true },
      quiet_hours: { enabled: true, start: "23:00", end: "06:00" },
      summary: { enabled: false },
      inbound: { enabled: false },
      notifications: { enabled: true, runStarted: true, includeAnswer: true },
      allowPrompts: true,
    });
    const settings = await loadSettings();
    const t = settings.loadUserSettings().telegram;
    expect(settings.resolveTelegramNotifySettings(t)).toMatchObject({
      enabled: false,
      runStarted: false,
      includeAnswer: false,
      quietHours: { enabled: true, from: "23:00", to: "06:00" },
    });
    expect(settings.telegramPromptsAllowed(t)).toBe(false);
  });

  it("writes a CLI change under Desktop's names, keeping the rest", async () => {
    writeRemote({ enabled: false, inbound: { enabled: true }, events: { blocked: true, started: true } });
    const settings = await loadSettings();
    const t = settings.loadUserSettings().telegram;
    const n = settings.resolveTelegramNotifySettings(t);
    settings.saveUserSettings({ telegram: { ...t, notifications: { ...n, enabled: true, runStarted: false } } });

    const remote = JSON.parse(fs.readFileSync(path.join(sharedHome, "remote.json"), "utf-8")).telegram;
    expect(remote.enabled).toBe(true);
    expect(remote.events).toMatchObject({ blocked: true, started: false });
    expect(remote.inbound.enabled).toBe(true);
  });
});
