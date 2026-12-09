import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";

let restoreHome: (() => void) | null = null;

/**
 * `settings.ts` snapshots `os.homedir()` into USER_DIR when it is imported, so
 * the temp home has to be in place before the import: pointHomeAt sets HOME.
 */
async function importLoadResumeLatest(mockedHome: string) {
  restoreHome?.();
  restoreHome = pointHomeAt(mockedHome);
  vi.resetModules();
  vi.doUnmock("os");
  vi.doMock("os", async () => {
    const actual = await vi.importActual<typeof import("os")>("os");
    return {
      ...actual,
      homedir: () => mockedHome,
    };
  });

  const mod = await import("./settings");
  return mod.loadResumeLatest;
}

function writeUserSettings(home: string, data: unknown): void {
  const dir = path.join(home, ".cortex", "cli");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "user-settings.json"), JSON.stringify(data));
}

afterEach(() => {
  restoreHome?.();
  restoreHome = null;
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock("os");
});

describe("loadResumeLatest", () => {
  it("defaults to false when no settings file exists", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-resume-home-"));
    const loadResumeLatest = await importLoadResumeLatest(home);

    expect(loadResumeLatest()).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("stays false when resumeLatest is not set", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-resume-home-"));
    writeUserSettings(home, { recapsEnabled: true });
    const loadResumeLatest = await importLoadResumeLatest(home);

    expect(loadResumeLatest()).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("returns true when resumeLatest is enabled", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-resume-home-"));
    writeUserSettings(home, { resumeLatest: true });
    const loadResumeLatest = await importLoadResumeLatest(home);

    expect(loadResumeLatest()).toBe(true);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("returns false when resumeLatest is explicitly disabled", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-resume-home-"));
    writeUserSettings(home, { resumeLatest: false });
    const loadResumeLatest = await importLoadResumeLatest(home);

    expect(loadResumeLatest()).toBe(false);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

/**
 * A Telegram bot token and both Slack tokens used to be written into
 * `user-settings.json` in plain text: `syncRemoteToShared` deleted them from a
 * copy for the shared file, but `saveUserSettings` still wrote the original
 * object locally. The file is 0600, which is not encryption, and it is the one
 * file people paste into a bug report.
 */
describe("channel tokens stay out of user-settings.json", () => {
  async function importSettings(mockedHome: string) {
    restoreHome?.();
    restoreHome = pointHomeAt(mockedHome);
    vi.resetModules();
    vi.doUnmock("os");
    vi.doMock("os", async () => {
      const actual = await vi.importActual<typeof import("os")>("os");
      return { ...actual, homedir: () => mockedHome };
    });
    return import("./settings");
  }

  function settingsFile(home: string): string {
    return path.join(home, ".cortex", "cli", "user-settings.json");
  }

  function rawSettings(home: string): string {
    return fs.readFileSync(settingsFile(home), "utf8");
  }

  function freshHome(): string {
    for (const name of ["TELEGRAM_BOT_TOKEN", "SLACK_BOT_TOKEN", "SLACK_APP_TOKEN"]) {
      vi.stubEnv(name, "");
    }
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-channel-home-"));
    writeUserSettings(home, {});
    return home;
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("does not write a Telegram bot token into the settings file", async () => {
    const home = freshHome();
    const { saveUserSettings, getTelegramBotToken } = await importSettings(home);
    const token = "123456789:AAF-not-a-real-telegram-token";

    saveUserSettings({ telegram: { botToken: token, approvedUserIds: [42] } });

    expect(rawSettings(home)).not.toContain(token);
    expect(getTelegramBotToken()).toBe(token);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("does not write Slack bot or app tokens into the settings file", async () => {
    const home = freshHome();
    const { saveUserSettings, getSlackBotToken, getSlackAppToken } = await importSettings(home);
    const botToken = "xoxb-not-a-real-slack-bot-token";
    const appToken = "xapp-not-a-real-slack-app-token";

    saveUserSettings({ slack: { botToken, appToken } });

    const file = rawSettings(home);
    expect(file).not.toContain(botToken);
    expect(file).not.toContain(appToken);
    expect(getSlackBotToken()).toBe(botToken);
    expect(getSlackAppToken()).toBe(appToken);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("moves a plaintext token left by an older build into the store on first read", async () => {
    const home = freshHome();
    const token = "987654321:AAF-legacy-plaintext-token";
    writeUserSettings(home, { telegram: { botToken: token, approvedUserIds: [7] } });
    const { getTelegramBotToken } = await importSettings(home);

    expect(getTelegramBotToken()).toBe(token);
    expect(rawSettings(home)).not.toContain(token);
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("cleans a plaintext copy when the store already holds the token", async () => {
    // The real shape on an install that paired after the store existed: the
    // token is in the store, so the getter returned early and the old copy in
    // the settings file stayed there forever.
    const home = freshHome();
    const token = "555555555:AAF-already-in-the-store";
    writeUserSettings(home, { telegram: { botToken: token } });
    const first = await importSettings(home);
    first.saveUserSettings({ telegram: { botToken: token } });
    // Put the copy back the way an older build left it.
    writeUserSettings(home, { telegram: { botToken: token } });

    expect(first.getTelegramBotToken()).toBe(token);
    expect(rawSettings(home)).not.toContain(token);
    fs.rmSync(home, { recursive: true, force: true });
  });
});

describe("provider resolution", () => {
  async function importSettings(mockedHome: string) {
    restoreHome?.();
    restoreHome = pointHomeAt(mockedHome);
    vi.resetModules();
    vi.doUnmock("os");
    vi.doMock("os", async () => {
      const actual = await vi.importActual<typeof import("os")>("os");
      return { ...actual, homedir: () => mockedHome };
    });
    return import("./settings");
  }

  function freshHome(): string {
    for (const name of ["CORTEX_PROVIDER", "XAI_API_KEY", "OPENROUTER_API_KEY"]) {
      vi.stubEnv(name, "");
    }
    return fs.mkdtempSync(path.join(os.tmpdir(), "cortex-provider-home-"));
  }

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("defaults to openrouter when nothing is configured", async () => {
    const home = freshHome();
    const { getProviderId } = await importSettings(home);

    expect(getProviderId()).toBe("openrouter");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("honours an explicit provider over a leftover legacy key", async () => {
    const home = freshHome();
    writeUserSettings(home, { apiKey: "legacy-key", provider: "anthropic" });
    const { getProviderId } = await importSettings(home);

    expect(getProviderId()).toBe("anthropic");
    fs.rmSync(home, { recursive: true, force: true });
  });
});
