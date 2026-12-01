import fs from "fs";
import os from "os";
import path from "path";
import semverGt from "semver/functions/gt.js";
import semverValid from "semver/functions/valid.js";
import { fetchLatestReleaseVersion, getCortexUserDir, getScriptInstallContext } from "./install-manager";

/**
 * "A newer Cortex CLI is out" notice for the TUI.
 *
 * Asks GitHub for the latest release at most once a day and remembers the
 * answer in ~/.cortex/cli/update-check.json, so startup never waits on the
 * network and an offline launch just shows nothing. The notice names the
 * command for however this copy was installed: the install script updates
 * itself with `cortex update`, npm and Homebrew copies update through them.
 * CORTEX_NO_UPDATE_CHECK=1 turns it off.
 */

export type InstallChannel = "script" | "npm" | "brew" | "source";

export interface UpdateNotice {
  latest: string;
  command: string;
}

interface CheckCache {
  checkedAt: number;
  latest: string | null;
}

const CHECK_EVERY_MS = 24 * 60 * 60 * 1000;

function cachePath(homeDir: string): string {
  return path.join(getCortexUserDir(homeDir), "update-check.json");
}

function readCache(homeDir: string): CheckCache | null {
  try {
    const raw = JSON.parse(fs.readFileSync(cachePath(homeDir), "utf8")) as Partial<CheckCache>;
    if (typeof raw.checkedAt !== "number") return null;
    return { checkedAt: raw.checkedAt, latest: typeof raw.latest === "string" ? raw.latest : null };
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

export interface CheckForUpdateOptions {
  now?: number;
  homeDir?: string;
  env?: NodeJS.ProcessEnv;
  channel?: InstallChannel;
  fetchLatest?: () => Promise<string | null>;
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
  const cached = readCache(homeDir);
  if (cached && now - cached.checkedAt < CHECK_EVERY_MS) {
    latest = cached.latest;
  } else {
    try {
      latest = await (options.fetchLatest ?? fetchLatestReleaseVersion)();
    } catch {
      latest = null;
    }
    // A failed check keeps the last known answer, and still waits a day.
    writeCache(homeDir, { checkedAt: now, latest: latest ?? cached?.latest ?? null });
    latest = latest ?? cached?.latest ?? null;
  }

  const valid = latest ? semverValid(latest) : null;
  if (!valid || !semverGt(valid, current)) return null;
  return { latest: valid, command: updateCommandFor(channel) };
}
