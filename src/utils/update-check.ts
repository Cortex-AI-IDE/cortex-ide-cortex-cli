import fs from "fs";
import os from "os";
import path from "path";
import semverGt from "semver/functions/gt.js";
import semverValid from "semver/functions/valid.js";
import {
  CORTEX_GITHUB_REPO,
  type DownloadProgress,
  fetchLatestReleaseVersion,
  getCortexUserDir,
  getScriptInstallContext,
  resolveInstalledVersion,
  runScriptManagedUpdate,
} from "./install-manager";

/**
 * "A newer Cortex CLI is out" notice for the TUI.
 *
 * Asks the Cortex server once a day (`/api/v1/cli/version/`) and remembers the
 * answer in ~/.cortex/cli/update-check.json, so startup never waits on the
 * network and an offline launch just shows nothing. The server publishes the
 * version (Admin panel > CLI version), which is how a release reaches every
 * terminal without shipping a new client; GitHub is the fallback for builds
 * that cannot reach cortex-ide.app. The notice names the command for however
 * this copy was installed, plus the /cli/ page for copy-and-paste.
 * CORTEX_NO_UPDATE_CHECK=1 turns it off.
 */

export type InstallChannel = "script" | "npm" | "brew" | "source";

export interface UpdateNotice {
  latest: string;
  command: string;
  /** The /cli/ page, shown as the copy-paste fallback when the server answered. */
  url?: string;
}

/** One answer from the Cortex server. `reachable: false` means "ask GitHub". */
export interface ServerUpdateCheck {
  reachable: boolean;
  update: ServerUpdate | null;
}

export interface ServerUpdate {
  latest: string;
  command?: string;
  url?: string;
}

interface CheckCache {
  checkedAt: number;
  latest: string | null;
  command?: string;
  url?: string;
}

const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;
// Kept in step with providers/catalog.ts, which is the same server for models.
const DEFAULT_SERVER_URL = "https://cortex-ide.app";
// A fork's releases are not on cortex-ide.app, so it is asked only for the
// repository this build actually came from.
const DEFAULT_RELEASES_REPO = "Cortex-AI-IDE/cortex-ide-cortex-cli";
const SERVER_TIMEOUT_MS = 4_000;
const MAX_COMMAND_LENGTH = 120;

function cachePath(homeDir: string): string {
  return path.join(getCortexUserDir(homeDir), "update-check.json");
}

function readCache(homeDir: string): CheckCache | null {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(homeDir), "utf8")) as Partial<CheckCache>;
    if (typeof raw.checkedAt !== "number") return null;
    return {
      checkedAt: raw.checkedAt,
      latest: typeof raw.latest === "string" ? raw.latest : null,
      command: typeof raw.command === "string" ? raw.command : undefined,
      url: typeof raw.url === "string" ? raw.url : undefined,
    };
  } catch {
    return null;
  }
}

function writeCache(homeDir: string, cache: CheckCache): void {
  try {
    const file = cachePath(homeDir);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, `${JSON.stringify(cache)}\n`, { mode: 0o600 });
  } catch {
    // A cache we cannot write only means asking again next launch.
  }
}

function samePath(a: string, b: string): boolean {
  const real = (p: string) => {
    try {
      return fs.realpathSync(p);
    } catch {
      return path.resolve(p);
    }
  };
  return real(a) === real(b);
}

/** How this copy of cortex was installed, from where its binary lives. */
export function detectInstallChannel(execPath = process.execPath, homeDir = os.homedir()): InstallChannel {
  const normalized = execPath.replace(/\\/g, "/");
  // The npm launcher runs the binary from the per-system package.
  if (normalized.includes("/node_modules/@cortex-ide/")) return "npm";
  if (normalized.includes("/Cellar/") || normalized.includes("/homebrew/")) return "brew";
  const script = getScriptInstallContext(homeDir);
  if (script && samePath(execPath, script.binaryPath)) return "script";
  // Running from a checkout (bun run src/index.ts): there is nothing to update.
  return "source";
}

export function updateCommandFor(channel: InstallChannel): string {
  switch (channel) {
    case "npm":
      return "npm install -g @cortex-ide/cli@latest";
    case "brew":
      return "brew upgrade cortex";
    default:
      return "cortex update";
  }
}

export interface SelfUpdateResult {
  success: boolean;
  message: string;
}

/** One update path for `cortex update`, `cortex --update` and `/update`. */
export async function runSelfUpdate(
  currentVersion: string,
  channel: InstallChannel = detectInstallChannel(),
  onProgress?: (progress: DownloadProgress) => void,
): Promise<SelfUpdateResult> {
  if (channel === "source") {
    const install =
      process.platform === "win32"
        ? "irm https://cortex-ide.app/install.ps1 | iex"
        : "curl -fsSL https://cortex-ide.app/install | bash";
    return {
      success: false,
      message: `This copy of cortex was not installed by the install script, so it cannot update itself. Install the latest release with:\n  ${install}`,
    };
  }
  if (channel !== "script") {
    return {
      success: false,
      message: `This cortex was installed with ${channel}. Update it with:\n  ${updateCommandFor(channel)}`,
    };
  }
  // Ask the installed binary what it really is. install.json can claim a
  // version whose swap never happened (the Windows apply script used to fail
  // silently), and comparing against that re-downloaded the same release on
  // every attempt.
  const result = await runScriptManagedUpdate(currentVersion, {
    onProgress,
    resolveVersion: () => resolveInstalledVersion(),
  });
  const updated = result.success && result.output.startsWith("Updated");
  return { success: result.success, message: updated ? `${result.output} Restart cortex to use it.` : result.output };
}

/** False when CORTEX_RELEASES_REPO points somewhere other than the Cortex repo. */
function onDefaultReleasesRepo(env: NodeJS.ProcessEnv): boolean {
  const repo = env.CORTEX_RELEASES_REPO?.trim() || CORTEX_GITHUB_REPO;
  return repo === DEFAULT_RELEASES_REPO;
}

function serverPlatform(): string {
  if (process.platform === "win32") return "windows";
  if (process.platform === "darwin") return "macos";
  return "linux";
}

/** A command we are willing to put on one line of the terminal, or nothing. */
function cleanCommand(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const oneLine = value.replace(/[\r\n]+/g, " ").trim();
  return oneLine && oneLine.length <= MAX_COMMAND_LENGTH ? oneLine : undefined;
}

function cleanUrl(value: unknown): string | undefined {
  if (typeof value !== "string" || !/^https?:\/\/\S+$/.test(value.trim())) return undefined;
  return value.trim();
}

/**
 * Ask the Cortex server for the published CLI version. Never throws: an
 * unreachable server (`reachable: false`) sends the caller to GitHub, and a
 * reachable server that reports nothing new is an answer in itself.
 */
export async function fetchServerUpdate(
  currentVersion: string,
  channel: InstallChannel,
  env: NodeJS.ProcessEnv = process.env,
): Promise<ServerUpdateCheck> {
  const base = (env.CORTEX_SERVER_URL || DEFAULT_SERVER_URL).replace(/\/+$/, "");
  const query = new URLSearchParams({
    current: currentVersion,
    os: serverPlatform(),
    arch: process.arch === "arm64" ? "arm64" : "x64",
    channel: channel === "source" ? "" : channel,
  });
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SERVER_TIMEOUT_MS);
  try {
    const res = await fetch(`${base}/api/v1/cli/version/?${query.toString()}`, {
      signal: controller.signal,
      headers: { Accept: "application/json" },
    });
    if (!res.ok) return { reachable: false, update: null };
    const data = (await res.json()) as Record<string, unknown>;
    if (data.update_available !== true || typeof data.latest_version !== "string") {
      return { reachable: true, update: null };
    }
    return {
      reachable: true,
      update: {
        latest: data.latest_version,
        command: cleanCommand(data.command),
        url: cleanUrl(data.url),
      },
    };
  } catch {
    return { reachable: false, update: null };
  } finally {
    clearTimeout(timer);
  }
}

export interface CheckForUpdateOptions {
  now?: number;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  channel?: InstallChannel;
  fetchLatest?: () => Promise<string | null>;
  fetchServer?: () => Promise<ServerUpdateCheck>;
}

/** The notice to show, or null when this copy is current, the check is off, or it is a source checkout. */
export async function checkForUpdate(
  currentVersion: string,
  options: CheckForUpdateOptions = {},
): Promise<UpdateNotice | null> {
  const env = options.env ?? process.env;
  if (env.CORTEX_NO_UPDATE_CHECK && env.CORTEX_NO_UPDATE_CHECK !== "0") return null;
  const homeDir = options.homeDir ?? os.homedir();
  const channel = options.channel ?? detectInstallChannel(process.execPath, homeDir);
  if (channel === "source") return null;
  const current = semverValid(currentVersion);
  if (!current) return null;

  const now = options.now ?? Date.now();
  let latest: string | null;
  let command: string | undefined;
  let url: string | undefined;
  const cached = readCache(homeDir);
  if (cached && now - cached.checkedAt < CHECK_EVERY_MS) {
    latest = cached.latest;
    command = cached.command;
    url = cached.url;
  } else {
    // The server publishes the version; GitHub is the fallback for a build
    // that cannot reach it (an outage, a blocked domain) or does not use it
    // (a fork with CORTEX_RELEASES_REPO set).
    const askServer =
      options.fetchServer ??
      (() =>
        onDefaultReleasesRepo(env)
          ? fetchServerUpdate(current, channel, env)
          : Promise.resolve({ reachable: false, update: null }));
    let answer: ServerUpdateCheck;
    try {
      answer = await askServer();
    } catch {
      answer = { reachable: false, update: null };
    }
    // The server's answer is authoritative, including "nothing new": it is
    // where the version is published, so a rollback is visible too.
    if (answer.reachable) {
      latest = answer.update?.latest ?? null;
      command = answer.update?.command;
      url = answer.update?.url;
    } else {
      try {
        latest = await (options.fetchLatest ?? fetchLatestReleaseVersion)();
      } catch {
        latest = null;
      }
      if (!latest) {
        // Offline: keep the last known answer rather than forgetting it, and
        // still wait a day before asking again.
        latest = cached?.latest ?? null;
        command = cached?.command;
        url = cached?.url;
      }
    }
    writeCache(homeDir, { checkedAt: now, latest, command, url });
  }

  const valid = latest ? semverValid(latest) : null;
  if (!valid || !semverGt(valid, current)) return null;
  return { latest: valid, command: command ?? updateCommandFor(channel), url };
}
