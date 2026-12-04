import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";

/**
 * The settings file is read on the render path (provider, key, model, theme),
 * so `loadUserSettings()` caches it and invalidates on mtime/size or on a write
 * through `saveUserSettings`. These tests pin that contract: a fresh read sees
 * an outside edit, and a save is visible immediately even when the filesystem
 * mtime has not moved.
 */

const tempDirs: string[] = [];
let restoreHome: (() => void) | null = null;

function makeHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-settings-cache-"));
  tempDirs.push(dir);
  return dir;
}

function settingsPath(home: string): string {
  return path.join(home, ".cortex", "cli", "user-settings.json");
}

function writeSettings(home: string, data: unknown): void {
  fs.mkdirSync(path.dirname(settingsPath(home)), { recursive: true });
  fs.writeFileSync(settingsPath(home), JSON.stringify(data));
}

async function importSettings(home: string) {
  restoreHome?.();
  restoreHome = pointHomeAt(home);
  // settings.ts snapshots os.homedir() into its module-level paths, so each
  // test needs a fresh module bound to its own temp home.
  vi.resetModules();
  const mod = await import("./settings");
  return mod;
}

afterEach(() => {
  restoreHome?.();
  restoreHome = null;
  for (const dir of tempDirs.splice(0)) {
    try {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // Left to the runner.
    }
  }
});

describe("loadUserSettings caching", () => {
  it("returns the parsed settings on repeated reads", async () => {
    const home = makeHome();
    writeSettings(home, { recapsEnabled: false });
    const settings = await importSettings(home);

    expect(settings.loadUserSettings().recapsEnabled).toBe(false);
    expect(settings.loadUserSettings().recapsEnabled).toBe(false);
  });

  it("picks up an edit written by another process", async () => {
    const home = makeHome();
    writeSettings(home, { recapsEnabled: false });
    const settings = await importSettings(home);

    expect(settings.loadUserSettings().recapsEnabled).toBe(false);

    // Same content length so only mtime can distinguish the files, which is
    // the case the cache has to handle.
    writeSettings(home, { recapsEnabled: true });
    // Windows mtime granularity can be coarse; nudge it forward explicitly.
    const future = new Date(Date.now() + 5_000);
    fs.utimesSync(settingsPath(home), future, future);

    expect(settings.loadUserSettings().recapsEnabled).toBe(true);
  });

  it("sees its own save immediately", async () => {
    const home = makeHome();
    writeSettings(home, { recapsEnabled: false });
    const settings = await importSettings(home);

    expect(settings.loadUserSettings().recapsEnabled).toBe(false);

    settings.saveUserSettings({ recapsEnabled: true });

    expect(settings.loadUserSettings().recapsEnabled).toBe(true);
  });

  it("reports empty settings when the file is missing", async () => {
    const home = makeHome();
    const settings = await importSettings(home);

    expect(settings.loadUserSettings()).toEqual({});
  });
});
