import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { McpServerConfig } from "../utils/settings";
import {
  BROWSER_MODES,
  browserLaunchArgs,
  browserMode,
  chromeStatus,
  chromeUserDataDirs,
  isBrowserMode,
  isChromeDevtools,
  isPlaywright,
  setBrowserMode,
  shouldBlockPlaywright,
} from "./ai-browser";

let home = "";
let sharedHome = "";

function server(id: string, command: string, args: string[] = []): McpServerConfig {
  return { id, label: id.toUpperCase(), enabled: true, transport: "stdio", command, args };
}

function settingsFile(): string {
  return path.join(sharedHome, "settings.json");
}

function readJson(file: string): Record<string, unknown> {
  return JSON.parse(fs.readFileSync(file, "utf-8"));
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-browser-home-"));
  sharedHome = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-browser-shared-"));
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CORTEX_HOME", sharedHome);
  vi.stubEnv("XDG_CONFIG_HOME", path.join(home, ".config"));
});

afterEach(() => {
  vi.unstubAllEnvs();
  fs.rmSync(home, { recursive: true, force: true });
  fs.rmSync(sharedHome, { recursive: true, force: true });
});

describe("browser mode", () => {
  it("defaults to a separate test browser", () => {
    expect(BROWSER_MODES).toEqual(["own", "separate"]);
    expect(browserMode()).toBe("separate");
  });

  it("rejects anything that is not a known mode", () => {
    expect(isBrowserMode("own")).toBe(true);
    expect(isBrowserMode("separate")).toBe(true);
    expect(isBrowserMode("chrome")).toBe(false);
    expect(isBrowserMode(undefined)).toBe(false);
  });

  it("saves the choice to Desktop's settings.json and to preferences.json", () => {
    fs.writeFileSync(settingsFile(), JSON.stringify({ theme: "dark", browser: { zoom: 1 } }));

    expect(setBrowserMode("own")).toBe("own");

    // Other preferences survive the write.
    const desktop = readJson(settingsFile());
    expect(desktop.theme).toBe("dark");
    expect(desktop.browser).toMatchObject({ zoom: 1, ai_browser: "own" });
    expect(readJson(path.join(sharedHome, "preferences.json")).browser).toMatchObject({ aiBrowser: "own" });
    expect(browserMode()).toBe("own");
  });

  it("prefers Desktop's settings.json over the CLI's own copy", () => {
    fs.writeFileSync(settingsFile(), JSON.stringify({ browser: { ai_browser: "own" } }));
    fs.writeFileSync(
      path.join(sharedHome, "preferences.json"),
      JSON.stringify({ version: 1, browser: { aiBrowser: "separate" } }),
    );
    expect(browserMode()).toBe("own");
  });

  it("reads the CLI copy when Desktop never wrote one", () => {
    fs.writeFileSync(
      path.join(sharedHome, "preferences.json"),
      JSON.stringify({ version: 1, browser: { aiBrowser: "own" } }),
    );
    expect(browserMode()).toBe("own");
  });
});

describe("browserLaunchArgs", () => {
  const devtools = server("chrome", "npx", ["-y", "chrome-devtools-mcp@latest"]);

  it("adds --autoConnect only for chrome-devtools in own mode", () => {
    expect(browserLaunchArgs(devtools, "own")).toEqual(["--autoConnect"]);
    expect(browserLaunchArgs(devtools, "separate")).toEqual([]);
  });

  it("leaves a server that already chooses a browser untouched", () => {
    const configured = server("chrome", "npx", ["chrome-devtools-mcp", "--isolated"]);
    expect(browserLaunchArgs(configured, "own")).toEqual([]);

    const withFlag = server("chrome", "npx", ["chrome-devtools-mcp", "--browser-url=http://127.0.0.1:9222"]);
    expect(browserLaunchArgs(withFlag, "own")).toEqual([]);
  });

  it("ignores servers that are not chrome-devtools", () => {
    expect(browserLaunchArgs(server("pw", "npx", ["@playwright/mcp@latest"]), "own")).toEqual([]);
  });
});

describe("which server is which", () => {
  it("recognises chrome-devtools and Playwright by command or arguments", () => {
    expect(isChromeDevtools(server("c", "npx", ["-y", "chrome-devtools-mcp@latest"]))).toBe(true);
    expect(isPlaywright(server("p", "npx", ["@playwright/mcp@latest"]))).toBe(true);
    expect(isPlaywright(server("p", "/usr/local/bin/playwright-mcp"))).toBe(true);
    expect(isPlaywright(server("g", "npx", ["@modelcontextprotocol/server-github"]))).toBe(false);
  });

  it("refuses a Playwright call in own mode, because it would open a signed-out browser", () => {
    const playwright = server("p", "npx", ["@playwright/mcp@latest"]);
    fs.writeFileSync(settingsFile(), JSON.stringify({ browser: { ai_browser: "own" } }));
    expect(shouldBlockPlaywright(playwright)).toBe(true);

    fs.writeFileSync(settingsFile(), JSON.stringify({ browser: { ai_browser: "separate" } }));
    expect(shouldBlockPlaywright(playwright)).toBe(false);
  });
});

describe("chrome status", () => {
  it("lists the profile folders Chrome, Chromium, snap and Flatpak use", () => {
    const dirs = chromeUserDataDirs();
    expect(dirs[0]).toBe(path.join(home, ".config", "google-chrome"));
    expect(dirs).toContain(path.join(home, ".config", "chromium"));
    expect(dirs).toContain(path.join(home, "snap", "chromium", "common", "chromium"));
  });

  it("reports ready in separate mode and setup-needed in own mode until the port file exists", () => {
    expect(chromeStatus()).toMatchObject({ mode: "separate", debugging: false, ready: true });

    fs.writeFileSync(settingsFile(), JSON.stringify({ browser: { ai_browser: "own" } }));
    expect(chromeStatus()).toMatchObject({ mode: "own", debugging: false, ready: false });

    const profile = path.join(home, ".config", "google-chrome");
    fs.mkdirSync(profile, { recursive: true });
    fs.writeFileSync(path.join(profile, "DevToolsActivePort"), "9222\n/devtools/browser/abc\n");
    expect(chromeStatus()).toMatchObject({ mode: "own", debugging: true, ready: true });
  });
});
