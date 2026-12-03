import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";

let restoreHome: (() => void) | null = null;

/**
 * `settings.ts` snapshots `os.homedir()` into USER_DIR when it is imported, so
 * the temp home has to be in place before the import. The os mock alone is not
 * enough on Windows, where os.homedir() reads USERPROFILE: pointHomeAt sets
 * every name the platforms consult.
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

  it("keeps legacy installs on xai when an old top-level xAI key exists", async () => {
    const home = freshHome();
    writeUserSettings(home, { apiKey: "xai-legacy" });
    const { getApiKey, getProviderId } = await importSettings(home);

    expect(getProviderId()).toBe("xai");
    expect(getApiKey()).toBe("xai-legacy");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("picks xai when only XAI_API_KEY is set", async () => {
    const home = freshHome();
    vi.stubEnv("XAI_API_KEY", "xai-from-env");
    const { getApiKey, getProviderId } = await importSettings(home);

    expect(getProviderId()).toBe("xai");
    expect(getApiKey()).toBe("xai-from-env");
    fs.rmSync(home, { recursive: true, force: true });
  });

  it("honours an explicit provider over a leftover xAI key", async () => {
    const home = freshHome();
    writeUserSettings(home, { apiKey: "xai-legacy", provider: "anthropic" });
    const { getProviderId } = await importSettings(home);

    expect(getProviderId()).toBe("anthropic");
    fs.rmSync(home, { recursive: true, force: true });
  });
});
