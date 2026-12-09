import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { McpServerConfig } from "../utils/settings";
import { readSharedPreferences, sharedPaths, updateSharedPreferences } from "../utils/shared-state";

/**
 * Which Chrome the AI's browser tools drive.
 *
 * `own` attaches chrome-devtools-mcp to the Chrome the user already runs, with
 * their sign-ins, through `--autoConnect`. `separate` (the default) lets the
 * server start its own empty automated profile, which is what a fresh install
 * gets and what most automated runs want.
 *
 * Playwright is the odd one out: it always launches its own browser, so in
 * `own` mode a Playwright call would browse as a signed-out stranger while the
 * user watches their own window. Those calls are refused with an explanation
 * (mcp/pool.ts) instead of being run.
 *
 * The choice is shared with Cortex Desktop: `browser.ai_browser` in
 * `~/.cortex/settings.json`, with the CLI's own `preferences.json` as the copy
 * for a machine where Desktop never ran.
 */

export const BROWSER_MODES = ["own", "separate"] as const;
export type BrowserMode = (typeof BROWSER_MODES)[number];

export const DEFAULT_BROWSER_MODE: BrowserMode = "separate";

/** The one-time Chrome toggle `own` mode needs. */
export const REMOTE_DEBUGGING_URL = "chrome://inspect/#remote-debugging";

/**
 * Arguments in a user's own config that already choose a browser. Adding
 * `--autoConnect` beside one of them would fight it, so they win.
 */
const CONNECTION_FLAGS = new Set([
  "--autoConnect",
  "--auto-connect",
  "--browserUrl",
  "--browser-url",
  "-u",
  "--wsEndpoint",
  "--ws-endpoint",
  "-w",
  "--userDataDir",
  "--user-data-dir",
  "--isolated",
  "--executablePath",
  "--executable-path",
  "-e",
  "--headless",
]);

export function isBrowserMode(value: unknown): value is BrowserMode {
  return typeof value === "string" && (BROWSER_MODES as readonly string[]).includes(value);
}

/** The saved mode, falling back to `separate` for anything unrecognised. */
export function browserMode(): BrowserMode {
  const desktop = readDesktopMode();
  if (desktop) return desktop;
  try {
    const shared = readSharedPreferences();
    const browser = shared.browser;
    if (browser && typeof browser === "object") {
      const value = (browser as Record<string, unknown>).aiBrowser;
      if (isBrowserMode(value)) return value;
    }
  } catch {
    /* an unreadable preferences file must not stop a turn */
  }
  return DEFAULT_BROWSER_MODE;
}

/** `browser.ai_browser` from `~/.cortex/settings.json`, if it is set. */
function readDesktopMode(): BrowserMode | null {
  try {
    const file = sharedPaths().settings;
    if (!fs.existsSync(file)) return null;
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, unknown>;
    const browser = parsed.browser;
    if (!browser || typeof browser !== "object") return null;
    const value = (browser as Record<string, unknown>).ai_browser;
    return isBrowserMode(value) ? value : null;
  } catch {
    return null;
  }
}

/**
 * Write `browser.ai_browser` into Desktop's settings.json, merging into what is
 * already there so no other preference is lost. A failure is not fatal: the
 * CLI's own copy still records the choice.
 */
function writeDesktopMode(mode: BrowserMode): void {
  const file = sharedPaths().settings;
  try {
    const current = fs.existsSync(file) ? (JSON.parse(fs.readFileSync(file, "utf-8")) as Record<string, unknown>) : {};
    const browser = current.browser && typeof current.browser === "object" ? current.browser : {};
    const next = { ...current, browser: { ...(browser as Record<string, unknown>), ai_browser: mode } };
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`, { encoding: "utf-8", mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch {
    /* Desktop may be holding the file; the CLI copy is enough for this run */
  }
}

/** Save the mode; the pool reconnects chrome-devtools on the next turn. */
export function setBrowserMode(mode: BrowserMode): BrowserMode {
  const next = isBrowserMode(mode) ? mode : DEFAULT_BROWSER_MODE;
  writeDesktopMode(next);
  try {
    updateSharedPreferences({ browser: { aiBrowser: next } });
  } catch {
    /* preferences are an enhancement; keep the in-memory answer */
  }
  return next;
}

function parts(server: Pick<McpServerConfig, "command" | "args">): string[] {
  return [server.command ?? "", ...(server.args ?? [])];
}

export function isChromeDevtools(server: Pick<McpServerConfig, "command" | "args">): boolean {
  return parts(server).some((part) => part.includes("chrome-devtools-mcp"));
}

export function isPlaywright(server: Pick<McpServerConfig, "command" | "args">): boolean {
  const list = parts(server);
  if (list.some((part) => part.includes("@playwright/mcp"))) return true;
  const command = server.command ?? "";
  return path.basename(command).toLowerCase().startsWith("playwright-mcp");
}

/**
 * Extra arguments to start an MCP server with, for the chosen mode.
 *
 * Only chrome-devtools in `own` mode gets anything, and only when the user's
 * config has not already picked a browser itself.
 */
export function browserLaunchArgs(
  server: Pick<McpServerConfig, "command" | "args">,
  mode: BrowserMode = browserMode(),
): string[] {
  if (mode !== "own" || !isChromeDevtools(server)) return [];
  for (const arg of server.args ?? []) {
    if (CONNECTION_FLAGS.has(arg.split("=", 1)[0] ?? "")) return [];
  }
  return ["--autoConnect"];
}

/**
 * Where Chrome keeps its profile on Linux, most common first.
 *
 * Chrome, Chromium, the beta and unstable channels, the snap package and the
 * two Flatpak builds all name the folder differently, and a user with Chrome
 * installed twice has two of them. The DevTools port file is looked up in each
 * rather than guessed from the first one that exists.
 */
export function chromeUserDataDirs(): string[] {
  const config = process.env.XDG_CONFIG_HOME?.trim() || path.join(os.homedir(), ".config");
  const home = os.homedir();
  return [
    path.join(config, "google-chrome"),
    path.join(config, "chromium"),
    path.join(config, "google-chrome-beta"),
    path.join(config, "google-chrome-unstable"),
    path.join(home, "snap", "chromium", "common", "chromium"),
    path.join(home, ".var", "app", "com.google.Chrome", "config", "google-chrome"),
    path.join(home, ".var", "app", "org.chromium.Chromium", "config", "chromium"),
  ];
}

/** The profile folder to describe in a message: the first that exists. */
export function chromeUserDataDir(): string {
  const dirs = chromeUserDataDirs();
  return dirs.find((dir) => fs.existsSync(dir)) ?? dirs[0] ?? path.join(os.homedir(), ".config", "google-chrome");
}

/**
 * Whether remote debugging is on in any installed Chrome.
 *
 * chrome-devtools-mcp reads `DevToolsActivePort` from the profile folder, and
 * Chrome only writes it while remote debugging is on, so its presence is the
 * check. A missing file is the normal first-run state, not an error.
 */
export function chromeDebuggingEnabled(): boolean {
  return chromeUserDataDirs().some((dir) => fs.existsSync(path.join(dir, "DevToolsActivePort")));
}

export function chromeStatus(): {
  mode: BrowserMode;
  debugging: boolean;
  ready: boolean;
  setupUrl: string;
} {
  const debugging = chromeDebuggingEnabled();
  const mode = browserMode();
  return { mode, debugging, ready: mode === "separate" || debugging, setupUrl: REMOTE_DEBUGGING_URL };
}

/**
 * The message a Playwright tool returns in `own` mode.
 *
 * Playwright always launches its own Chrome, so with the user signed in
 * elsewhere it would browse as a stranger: the agent picks Playwright for a
 * signed-in dashboard and quietly sees the signed-out version.
 */
export const PLAYWRIGHT_BLOCKED_MESSAGE =
  "Browser for AI is set to your own Chrome, and this Playwright tool would open a SEPARATE " +
  "automated browser without your sign-ins. Nothing was run. Use the chrome-devtools tools " +
  "instead (new_page / navigate_page, take_snapshot, click, fill, take_screenshot): they work " +
  "in your Chrome.";

/** True when a Playwright call should be refused rather than run. */
export function shouldBlockPlaywright(server: Pick<McpServerConfig, "command" | "args">): boolean {
  return browserMode() === "own" && isPlaywright(server);
}

/** The `~/.cortex/settings.json` path, exposed for the docs and tests. */
export function sharedSettingsPath(): string {
  return sharedPaths().settings;
}
