import { spawn, spawnSync } from "child_process";
import { createHash } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import readline from "readline";
import semverGt from "semver/functions/gt.js";
import semverValid from "semver/functions/valid.js";

/**
 * GitHub "owner/repo" that publishes Cortex CLI release binaries. Empty until
 * the Cortex repository exists, which keeps `cortex update` from ever pulling
 * a binary from an unrelated repo; set CORTEX_RELEASES_REPO to enable it.
 */
/** GitHub repo that publishes Cortex CLI releases (install.sh and install.ps1 have the same line). */
const DEFAULT_RELEASES_REPO = "Cortex-AI-IDE/cortex-ide-cortex-cli";
export const CORTEX_GITHUB_REPO = process.env.CORTEX_RELEASES_REPO?.trim() || DEFAULT_RELEASES_REPO;
export const CORTEX_RELEASES_API = CORTEX_GITHUB_REPO
  ? `https://api.github.com/repos/${CORTEX_GITHUB_REPO}/releases`
  : "";
const RELEASE_TAG_PREFIX = "cortex@";
/**
 * Updates are fetched through cortex-ide.app, which counts them by OS and
 * version (no personal data) and redirects to the same GitHub file, as the
 * install scripts do. CORTEX_DOWNLOAD_BASE=off goes straight to GitHub; a
 * custom CORTEX_RELEASES_REPO always does.
 */
const DEFAULT_DOWNLOAD_BASE = "https://cortex-ide.app/cli/download";

/** The counted download URL for this update, or null to use GitHub directly. */
export function countedDownloadUrl(
  assetName: string,
  version: string,
  env: NodeJS.ProcessEnv = process.env,
  repo: string = CORTEX_GITHUB_REPO,
): string | null {
  const base = env.CORTEX_DOWNLOAD_BASE ?? DEFAULT_DOWNLOAD_BASE;
  if (!base || base === "off" || repo !== DEFAULT_RELEASES_REPO) return null;
  return `${base.replace(/\/+$/, "")}/${encodeURIComponent(assetName)}?v=${encodeURIComponent(version)}&via=update`;
}

/**
 * Headers for the binary request. CORTEX_CI=1 marks our own test downloads,
 * which the server does not count (as install.sh and install.ps1 do).
 */
export function downloadHeaders(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const headers: Record<string, string> = { Accept: "application/octet-stream" };
  if (env.CORTEX_CI === "1") headers["X-Cortex-CI"] = "1";
  return headers;
}
export const SCRIPT_INSTALL_METHOD = "script";

const FETCH_TIMEOUT_MS = 5_000;
/** A binary download may legitimately pause; only give up when bytes stop arriving. */
const DOWNLOAD_IDLE_TIMEOUT_MS = 60_000;
const INSTALL_SCHEMA_VERSION = 1;
const PENDING_METADATA_NAME = "install.json.next";
const PATH_MARKER = "# cortex";
const CONFIG_FILENAMES = ["user-settings.json", "AGENTS.md"];
const DATA_ENTRIES = ["daemon.pid", "delegations", "cortex.db", "models", "schedules"];

/** Every system a release ships a file for (see .github/workflows/release.yml). */
export const RELEASE_KEYS = ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64", "windows-x64"] as const;
export type ReleaseKey = (typeof RELEASE_KEYS)[number];

function releaseTarget(key: ReleaseKey): ReleaseTarget {
  const windows = key.startsWith("windows");
  return { key, assetName: `cortex-${key}${windows ? ".exe" : ""}`, binaryName: windows ? "cortex.exe" : "cortex" };
}

export interface ReleaseTarget {
  key: ReleaseKey;
  assetName: string;
  binaryName: string;
}

export interface ScriptInstallMetadata {
  schemaVersion: number;
  installMethod: typeof SCRIPT_INSTALL_METHOD;
  version: string;
  repo: string;
  binaryPath: string;
  installDir: string;
  assetName: string;
  target: ReleaseTarget["key"];
  installedAt: string;
  shellConfigPath?: string;
  pathCommand?: string;
}

export interface ScriptInstallContext {
  metadata: ScriptInstallMetadata;
  target: ReleaseTarget;
  binaryPath: string;
}

export interface ScriptUpdateRunResult {
  success: boolean;
  output: string;
}

export interface ScriptUninstallOptions {
  dryRun?: boolean;
  force?: boolean;
  keepConfig?: boolean;
  keepData?: boolean;
}

export interface ScriptUninstallPlan {
  removePaths: string[];
  pruneDirs: string[];
  pathCleanup?: { configFile: string; command: string };
  /** Windows: install.ps1 added this folder to the user PATH (there is no shell config file). */
  windowsPathDir?: string;
}

interface GitHubReleaseAsset {
  name: string;
  browser_download_url: string;
}

interface GitHubRelease {
  tag_name: string;
  assets: GitHubReleaseAsset[];
}

interface ReleaseDownload {
  version: string;
  asset: GitHubReleaseAsset;
  checksums: GitHubReleaseAsset;
}

export function getCortexUserDir(homeDir = os.homedir()): string {
  return path.join(homeDir, ".cortex/cli");
}

export function getScriptInstallDir(homeDir = os.homedir()): string {
  return path.join(getCortexUserDir(homeDir), "bin");
}

export function getInstallMetadataPath(homeDir = os.homedir()): string {
  return path.join(getCortexUserDir(homeDir), "install.json");
}

export function getReleaseTargetForPlatform(platform = process.platform, arch = process.arch): ReleaseTarget | null {
  if (platform === "darwin" && arch === "arm64") return releaseTarget("darwin-arm64");
  if (platform === "darwin" && arch === "x64") return releaseTarget("darwin-x64");
  if (platform === "linux" && arch === "x64") return releaseTarget("linux-x64");
  if (platform === "linux" && arch === "arm64") return releaseTarget("linux-arm64");
  // Windows on ARM runs the x64 build through Windows' own x64 emulation.
  if (platform === "win32" && (arch === "x64" || arch === "arm64")) return releaseTarget("windows-x64");
  return null;
}

export function loadScriptInstallMetadata(homeDir = os.homedir()): ScriptInstallMetadata | null {
  const metadataPath = getInstallMetadataPath(homeDir);
  try {
    if (!fs.existsSync(metadataPath)) return null;
    const parsed = JSON.parse(fs.readFileSync(metadataPath, "utf8")) as Partial<ScriptInstallMetadata>;
    if (parsed.installMethod !== SCRIPT_INSTALL_METHOD) return null;
    if (
      typeof parsed.binaryPath !== "string" ||
      typeof parsed.installDir !== "string" ||
      typeof parsed.assetName !== "string" ||
      typeof parsed.target !== "string"
    )
      return null;
    return {
      schemaVersion: INSTALL_SCHEMA_VERSION,
      installMethod: SCRIPT_INSTALL_METHOD,
      version: typeof parsed.version === "string" ? parsed.version : "unknown",
      repo: typeof parsed.repo === "string" ? parsed.repo : CORTEX_GITHUB_REPO,
      binaryPath: parsed.binaryPath,
      installDir: parsed.installDir,
      assetName: parsed.assetName,
      target: parsed.target as ReleaseTarget["key"],
      installedAt: typeof parsed.installedAt === "string" ? parsed.installedAt : new Date(0).toISOString(),
      shellConfigPath: typeof parsed.shellConfigPath === "string" ? parsed.shellConfigPath : undefined,
      pathCommand: typeof parsed.pathCommand === "string" ? parsed.pathCommand : undefined,
    };
  } catch {
    return null;
  }
}

export function saveScriptInstallMetadata(metadata: ScriptInstallMetadata, homeDir = os.homedir()): void {
  const metadataPath = getInstallMetadataPath(homeDir);
  fs.mkdirSync(path.dirname(metadataPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(metadataPath, `${JSON.stringify(metadata, null, 2)}\n`, { mode: 0o600 });
}

/**
 * The version actually installed, preferring what the binary reports.
 *
 * install.json records the version the updater *intended* to install, and on
 * Windows the swap happens in a detached script after the parent has already
 * written it. When that script failed, install.json claimed 1.1.22 while the
 * exe was still 1.1.21, so every later update compared against a version that
 * was never installed and kept re-downloading. Ask the binary first; fall back
 * to the metadata only when it cannot be run.
 */
export function resolveInstalledVersion(
  homeDir = os.homedir(),
  probe: (binaryPath: string) => string | null = readBinaryVersion,
): string | null {
  const metadata = loadScriptInstallMetadata(homeDir);
  if (!metadata) return null;
  const reported = probe(metadata.binaryPath);
  return reported ?? metadata.version;
}

/** `cortex --version` from the installed binary, or null if it will not run. */
function readBinaryVersion(binaryPath: string): string | null {
  try {
    if (!fs.existsSync(binaryPath)) return null;
    const res = spawnSync(binaryPath, ["--version"], { encoding: "utf8", timeout: 10_000, windowsHide: true });
    if (res.status !== 0 || !res.stdout) return null;
    const match = res.stdout.match(/\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.-]+)?/);
    return match ? semverValid(match[0]) : null;
  } catch {
    return null;
  }
}

/** An update that a previous run downloaded and verified but could not install. */
export interface PendingWindowsUpdate {
  downloadedPath: string;
  tempDir: string;
}

/**
 * Find a complete download left in %TEMP% by an update that failed to swap.
 *
 * A successful download writes `apply-update.ps1` only after the checksum
 * passed, so its presence marks a file that is complete and safe to reuse.
 * Without this, every retry re-downloaded 127 MB over a slow connection.
 */
export function findPendingWindowsUpdate(
  tempRoot = os.tmpdir(),
  binaryPath?: string,
  expectedAssetName = getReleaseTargetForPlatform()?.assetName,
  expectedVersion?: string,
): PendingWindowsUpdate | null {
  if (!expectedAssetName) return null;
  let entries: string[];
  try {
    entries = fs.readdirSync(tempRoot);
  } catch {
    return null;
  }
  let best: PendingWindowsUpdate | null = null;
  let bestTime = -1;
  for (const name of entries) {
    if (!name.startsWith("cortex-update-")) continue;
    const dir = path.join(tempRoot, name);
    const asset = path.join(dir, expectedAssetName);
    const marker = path.join(dir, "apply-update.ps1");
    try {
      if (!fs.existsSync(marker) || !fs.existsSync(asset)) continue;
      // The asset name is the same for every release. Without the version
      // check a failed 1.1.27 download was reused for 1.1.28, failed the
      // checksum and aborted every update while looking like a fresh one.
      if (expectedVersion) {
        try {
          const meta = JSON.parse(fs.readFileSync(path.join(dir, PENDING_METADATA_NAME), "utf8")) as {
            version?: unknown;
          };
          if (meta.version !== expectedVersion) continue;
        } catch {
          continue;
        }
      }
      // A leftover that predates the current binary is older than what is
      // installed, so installing it would be a downgrade.
      if (binaryPath && fs.statSync(asset).mtimeMs < fs.statSync(binaryPath).mtimeMs) continue;
      const mtime = fs.statSync(asset).mtimeMs;
      if (mtime > bestTime) {
        bestTime = mtime;
        best = { downloadedPath: asset, tempDir: dir };
      }
    } catch {
      // Unreadable entry: ignore it and keep looking.
    }
  }
  return best;
}

export function getScriptInstallContext(homeDir = os.homedir()): ScriptInstallContext | null {
  const target = getReleaseTargetForPlatform();
  if (!target) return null;

  const metadata = loadScriptInstallMetadata(homeDir);
  if (metadata) {
    return {
      metadata,
      target: getReleaseTargetForPlatformKey(metadata.target) ?? target,
      binaryPath: metadata.binaryPath,
    };
  }

  return null;
}

export async function fetchLatestReleaseVersion(): Promise<string | null> {
  const release = await fetchReleaseJson(`${CORTEX_RELEASES_API}/latest`);
  if (release) return normalizeReleaseVersion(release.tag_name);
  // Rate-limited or unreachable API: the redirect still names the tag.
  const tag = await fetchLatestTagViaRedirect();
  return tag ? normalizeReleaseVersion(tag) : null;
}

export function parseChecksumsFile(contents: string): Map<string, string> {
  const result = new Map<string, string>();
  for (const rawLine of contents.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    result.set(match[2], match[1].toLowerCase());
  }
  return result;
}

export interface UpdateRunOptions {
  /** Called as the binary arrives, so a slow download still shows signs of life. */
  onProgress?: (progress: DownloadProgress) => void;
  /**
   * The version actually installed, when the caller can determine it more
   * reliably than `currentVersion`. `install.json` can claim a version whose
   * swap never happened, and comparing against it re-downloads the same
   * release forever.
   */
  resolveVersion?: () => string | null;
}

/**
 * True when the process that is running is not the binary install.json points
 * at. On Windows this is the difference between "updated" and "nothing
 * changed": PATH can resolve an npm shim or an older installer copy while the
 * updater replaces ~/.cortex/cli/bin/cortex.exe.
 */
export function windowsRunningBinaryMismatch(runningPath: string, installedPath: string): boolean {
  const normalize = (value: string): string => {
    try {
      value = fs.realpathSync(value);
    } catch {
      /* the file may be gone; compare the literal path */
    }
    return path.resolve(value).replace(/\\/g, "/").toLowerCase();
  };
  return normalize(runningPath) !== normalize(installedPath);
}

export async function runScriptManagedUpdate(
  currentVersion: string,
  options: UpdateRunOptions = {},
): Promise<ScriptUpdateRunResult> {
  if (!CORTEX_GITHUB_REPO) {
    return {
      success: false,
      output: "Self-update is not configured: no Cortex release repository is set (CORTEX_RELEASES_REPO).",
    };
  }
  const context = getScriptInstallContext();
  if (!context) return notScriptManaged("update");

  // Windows only: if PATH resolves a different cortex.exe (an npm shim, an old
  // installer, a copy in Program Files), replacing install.json's binary would
  // leave the user's `cortex` command on the old version forever.
  if (
    process.platform === "win32" &&
    path.basename(process.execPath).toLowerCase() === "cortex.exe" &&
    windowsRunningBinaryMismatch(process.execPath, context.binaryPath)
  ) {
    return {
      success: false,
      output:
        `cortex is running from ${process.execPath}, but the install record points to ${context.binaryPath}. ` +
        `Run "${context.binaryPath}" update so the update lands in the copy you are using, ` +
        "or reinstall from https://cortex-ide.app/install.ps1.",
    };
  }

  // Prefer the version the installed binary reports over the one the caller
  // passed in, which may come from metadata written before a failed swap.
  const effectiveVersion = semverValid(options.resolveVersion?.() ?? "") ?? currentVersion;
  const normalizedCurrent = semverValid(effectiveVersion);
  if (!normalizedCurrent) {
    return { success: false, output: `Cannot update: current version "${effectiveVersion}" is invalid.` };
  }

  const release = await resolveReleaseDownload(context.target);
  if (!release) {
    return { success: false, output: "No matching release found for this platform." };
  }

  if (!semverGt(release.version, normalizedCurrent)) {
    return { success: true, output: `Already on the latest version (${normalizedCurrent}).` };
  }

  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-update-"));
  // Windows hands the file to a detached script that cannot run until this
  // process exits, so the temp dir must survive until then. Every other path,
  // including every failure, cleans up here.
  let handedToWindowsScript = false;
  try {
    const downloadedPath = path.join(tempDir, release.asset.name);
    // A previous attempt may already have the exact file: a failed Windows swap
    // leaves a verified download behind, and re-fetching 127 MB over a slow
    // link is the difference between an update and an apparent hang.
    const reusable =
      process.platform === "win32"
        ? findPendingWindowsUpdate(os.tmpdir(), context.binaryPath, release.asset.name, release.version)
        : null;
    if (reusable) {
      fs.copyFileSync(reusable.downloadedPath, downloadedPath);
      options.onProgress?.({ received: fs.statSync(downloadedPath).size, total: null });
    } else {
      // Counted download first, GitHub directly if cortex-ide.app fails. The
      // checksum below comes from GitHub either way.
      const counted = countedDownloadUrl(release.asset.name, release.version);
      try {
        if (!counted) throw new Error("not counted");
        await downloadBinary(counted, downloadedPath, { onProgress: options.onProgress });
      } catch {
        await downloadBinary(release.asset.browser_download_url, downloadedPath, { onProgress: options.onProgress });
      }
    }

    const checksumsText = await downloadText(release.checksums.browser_download_url);
    const expectedHash = parseChecksumsFile(checksumsText).get(release.asset.name);
    if (!expectedHash) return { success: false, output: `Missing checksum for ${release.asset.name}.` };

    if (sha256File(downloadedPath) !== expectedHash) {
      return { success: false, output: `Checksum mismatch for ${release.asset.name}; aborting.` };
    }

    fs.mkdirSync(path.dirname(context.binaryPath), { recursive: true, mode: 0o700 });

    if (process.platform === "win32") {
      const result = await applyWindowsUpdate(tempDir, downloadedPath, context, release);
      handedToWindowsScript = result.success;
      return result;
    }

    const staging = `${context.binaryPath}.new`;
    fs.copyFileSync(downloadedPath, staging);
    fs.chmodSync(staging, 0o755);
    fs.renameSync(staging, context.binaryPath);

    saveScriptInstallMetadata({
      ...context.metadata,
      version: release.version,
      installedAt: new Date().toISOString(),
    });

    return { success: true, output: `Updated to cortex ${release.version}.` };
  } catch (error) {
    return { success: false, output: error instanceof Error ? error.message : String(error) };
  } finally {
    if (!handedToWindowsScript) fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export function buildScriptUninstallPlan(
  options: ScriptUninstallOptions = {},
  homeDir = os.homedir(),
): ScriptUninstallPlan | null {
  const context = getScriptInstallContext(homeDir);
  if (!context) return null;

  const userDir = getCortexUserDir(homeDir);
  const removePaths = new Set<string>();
  const pruneDirs = new Set<string>();

  if (!options.keepConfig && !options.keepData) {
    removePaths.add(userDir);
  } else {
    removePaths.add(context.binaryPath);
    removePaths.add(getInstallMetadataPath(homeDir));
    if (!options.keepConfig) for (const f of CONFIG_FILENAMES) removePaths.add(path.join(userDir, f));
    if (!options.keepData) for (const e of DATA_ENTRIES) removePaths.add(path.join(userDir, e));
    pruneDirs.add(getScriptInstallDir(homeDir));
    pruneDirs.add(userDir);
  }

  return {
    removePaths: sortForRemoval([...removePaths]),
    pruneDirs: sortForRemoval([...pruneDirs]),
    windowsPathDir:
      process.platform === "win32" && context.metadata.pathCommand?.startsWith("user PATH")
        ? context.metadata.installDir
        : undefined,
    pathCleanup:
      context.metadata.shellConfigPath && context.metadata.pathCommand
        ? { configFile: context.metadata.shellConfigPath, command: context.metadata.pathCommand }
        : undefined,
  };
}

export async function runScriptManagedUninstall(options: ScriptUninstallOptions = {}): Promise<ScriptUpdateRunResult> {
  const plan = buildScriptUninstallPlan(options);
  if (!plan) return notScriptManaged("uninstall");

  if (options.dryRun) return { success: true, output: formatDryRun(plan, options) };

  if (!options.force) {
    if (!process.stdin.isTTY || !process.stdout.isTTY) {
      return { success: false, output: "Non-interactive terminal. Re-run with --force." };
    }
    if (!(await confirm("Remove cortex from this machine?"))) {
      return { success: false, output: "Uninstall cancelled." };
    }
  }

  try {
    if (plan.pathCleanup) removePathLine(plan.pathCleanup.configFile, plan.pathCleanup.command);
    if (plan.windowsPathDir) removeFromWindowsUserPath(plan.windowsPathDir);
    for (const p of plan.removePaths) fs.rmSync(p, { recursive: true, force: true });
    for (const d of plan.pruneDirs) removeDirIfEmpty(d);
    return { success: true, output: "Cortex uninstall complete." };
  } catch (error) {
    return { success: false, output: error instanceof Error ? error.message : String(error) };
  }
}

function notScriptManaged(action: string): ScriptUpdateRunResult {
  return {
    success: false,
    output: `This install is not script-managed, so \`cortex ${action}\` cannot proceed. Use the package manager you installed with, or reinstall via install.sh.`,
  };
}

function getReleaseTargetForPlatformKey(key: string): ReleaseTarget | null {
  return (RELEASE_KEYS as readonly string[]).includes(key) ? releaseTarget(key as ReleaseKey) : null;
}

async function resolveReleaseDownload(target: ReleaseTarget): Promise<ReleaseDownload | null> {
  const release = await fetchReleaseJson(`${CORTEX_RELEASES_API}/latest`);
  if (!release) return resolveReleaseViaRedirect(target);

  const version = normalizeReleaseVersion(release.tag_name);
  if (!version) return null;

  const asset = release.assets.find((a) => a.name === target.assetName);
  const checksums = release.assets.find((a) => a.name === "checksums.txt");
  if (!asset || !checksums) return null;

  return { version, asset, checksums };
}

/**
 * The latest release tag, read from GitHub's HTML redirect instead of the API.
 *
 * The unauthenticated API allows 60 requests an hour per IP; once that is spent
 * it answers 403, and an update then failed with "No matching release found"
 * even though the release existed. `/releases/latest` redirects to the tag and
 * carries no such limit, so it is the fallback.
 */
async function fetchLatestTagViaRedirect(): Promise<string | null> {
  if (!CORTEX_GITHUB_REPO) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(`https://github.com/${CORTEX_GITHUB_REPO}/releases/latest`, {
      redirect: "manual",
      signal: controller.signal,
    });
    clearTimeout(timer);
    const location = res.headers.get("location");
    if (!location) return null;
    const match = /\/releases\/tag\/([^/?#]+)/.exec(location);
    return match ? decodeURIComponent(match[1]) : null;
  } catch {
    return null;
  }
}

/** The same answer as the API path, built from the tag when the API is unavailable. */
async function resolveReleaseViaRedirect(target: ReleaseTarget): Promise<ReleaseDownload | null> {
  const tag = await fetchLatestTagViaRedirect();
  if (!tag) return null;
  const version = normalizeReleaseVersion(tag);
  if (!version) return null;
  const base = `https://github.com/${CORTEX_GITHUB_REPO}/releases/download/${encodeURIComponent(tag)}`;
  const asset = (name: string) => ({ name, browser_download_url: `${base}/${name}` });
  return { version, asset: asset(target.assetName), checksums: asset("checksums.txt") };
}

async function fetchReleaseJson(url: string): Promise<GitHubRelease | null> {
  if (!CORTEX_RELEASES_API) return null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: "application/vnd.github+json" } });
    clearTimeout(timer);
    return res.ok ? ((await res.json()) as GitHubRelease) : null;
  } catch {
    return null;
  }
}

function normalizeReleaseVersion(tagName: string): string | null {
  let version = tagName;
  if (version.startsWith(RELEASE_TAG_PREFIX)) version = version.slice(RELEASE_TAG_PREFIX.length);
  if (version.startsWith("v")) version = version.slice(1);
  return semverValid(version);
}

export interface DownloadProgress {
  received: number;
  total: number | null;
}

export interface DownloadOptions {
  /** Called after each chunk lands on disk, so a slow download is visibly alive. */
  onProgress?: (progress: DownloadProgress) => void;
  /** Abort when no bytes arrive for this long. A stalled connection must not hang forever. */
  idleTimeoutMs?: number;
}

/**
 * Download `url` to `dest`, streaming to disk as the bytes arrive.
 *
 * The old version buffered the whole body in memory and wrote it once at the
 * end, so a 127 MB Windows binary left the terminal on "Checking for a newer
 * Cortex CLI..." for minutes with an empty temp dir and no sign of life. This
 * writes each chunk as it comes, reports progress, and gives up if the
 * connection stalls instead of waiting indefinitely.
 */
export async function downloadBinary(url: string, dest: string, options: DownloadOptions = {}): Promise<void> {
  const idleTimeoutMs = options.idleTimeoutMs ?? DOWNLOAD_IDLE_TIMEOUT_MS;
  const res = await fetch(url, { headers: downloadHeaders() });
  if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);

  const total = Number(res.headers.get("content-length")) || null;
  const out = fs.createWriteStream(dest);
  let received = 0;
  try {
    if (!res.body) {
      const buffer = Buffer.from(await res.arrayBuffer());
      received = buffer.byteLength;
      out.write(buffer);
      options.onProgress?.({ received, total });
    } else {
      const reader = res.body.getReader();
      for (;;) {
        const chunk = await readWithIdleTimeout(reader, idleTimeoutMs);
        if (!chunk) break;
        received += chunk.byteLength;
        if (!out.write(Buffer.from(chunk))) await drain(out);
        options.onProgress?.({ received, total });
      }
    }
    out.end();
    await finished(out);
  } catch (error) {
    out.destroy();
    fs.rmSync(dest, { force: true });
    throw error;
  }
}

/** One `read()`, rejected if the body goes quiet for `idleTimeoutMs`. */
async function readWithIdleTimeout(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  idleTimeoutMs: number,
): Promise<Uint8Array | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stalled = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Download stalled: no data for ${Math.round(idleTimeoutMs / 1000)}s.`)),
      idleTimeoutMs,
    );
  });
  try {
    const { done, value } = await Promise.race([reader.read(), stalled]);
    return done ? null : value;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function drain(stream: fs.WriteStream): Promise<void> {
  return new Promise((resolve) => stream.once("drain", resolve));
}

function finished(stream: fs.WriteStream): Promise<void> {
  return new Promise((resolve, reject) => {
    stream.once("finish", resolve);
    stream.once("error", reject);
  });
}

export async function downloadText(url: string, timeoutMs = FETCH_TIMEOUT_MS): Promise<string> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new Error(`Download timed out after ${Math.round(timeoutMs / 1000)}s for ${url}`)),
      timeoutMs,
    );
  });
  try {
    const res = await Promise.race([fetch(url, { headers: { Accept: "text/plain" } }), timedOut]);
    if (!res.ok) throw new Error(`Download failed (${res.status}) for ${url}`);
    return await res.text();
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * The PowerShell that swaps the running binary on Windows.
 *
 * `cortex update` cannot overwrite its own exe while it is running, so it hands
 * the file to a detached script that waits for the process to exit.
 *
 * Windows locks the *image* of a running process: deleting or overwriting it
 * fails with "Access is denied", but renaming it succeeds. The old script did
 * `Move-Item -Force` straight onto the running exe, which always failed; with
 * `$ErrorActionPreference = 'Stop'` and `stdio: "ignore"` the failure was
 * invisible, the parent had already written install.json and printed success,
 * and the download was left in %TEMP% forever. So: rename the old exe aside,
 * move the new one in, and only then delete the old file and the temp dir.
 *
 * Every step is logged to apply-update.log next to the binary, and the temp dir
 * survives a failure so the download can be retried instead of re-fetched.
 */
export function buildWindowsApplyScript(
  downloadedPath: string,
  binaryPath: string,
  tempDir: string,
  metadataPath?: string,
): string {
  const log = path.join(path.dirname(binaryPath), "apply-update.log");
  const pendingMetadata = path.join(tempDir, PENDING_METADATA_NAME);
  return [
    "$ErrorActionPreference = 'Stop'",
    `$log = '${esc(log)}'`,
    `$new = '${esc(downloadedPath)}'`,
    `$target = '${esc(binaryPath)}'`,
    `$aside = '${esc(`${binaryPath}.old`)}'`,
    `$temp = '${esc(tempDir)}'`,
    `$meta = '${esc(metadataPath ?? "")}'`,
    `$metaNext = '${esc(pendingMetadata)}'`,
    'function Note($m) { try { "$(Get-Date -Format o) $m" | Out-File -FilePath $log -Append -Encoding utf8 } catch {} }',
    'Note "apply script started"',
    // The parent exits right after spawning us; give it a moment to let go.
    "Start-Sleep -Seconds 2",
    "try {",
    '  Note "applying $new to $target"',
    // Retry: the old process can hold the image for a moment after exit.
    "  $renamed = $false",
    "  for ($i = 0; $i -lt 20; $i++) {",
    "    try { if (Test-Path -LiteralPath $aside) { Remove-Item -LiteralPath $aside -Force -ErrorAction SilentlyContinue }; Rename-Item -LiteralPath $target -NewName (Split-Path -Leaf $aside) -ErrorAction Stop; $renamed = $true; break }",
    "    catch { Start-Sleep -Milliseconds 500 }",
    "  }",
    '  if (-not $renamed) { throw "could not rename $target aside" }',
    "  Note 'renamed old binary aside'",
    // A scanner can hold the freshly downloaded exe for a moment; retry the
    // move instead of failing the whole update on a transient lock.
    "  $moved = $false",
    "  for ($j = 0; $j -lt 20; $j++) {",
    "    try { Move-Item -LiteralPath $new -Destination $target -Force -ErrorAction Stop; $moved = $true; break }",
    "    catch { Start-Sleep -Milliseconds 500 }",
    "  }",
    '  if (-not $moved) { throw "could not move new binary into place" }',
    "  Note 'moved new binary into place'",
    // install.json is only written now: recording the new version before the
    // swap is what left it claiming 1.1.22 while the exe was still 1.1.21.
    "  if ($meta -and (Test-Path -LiteralPath $metaNext)) { Move-Item -LiteralPath $metaNext -Destination $meta -Force; Note 'recorded installed version' }",
    "  Remove-Item -LiteralPath $aside -Force -ErrorAction SilentlyContinue",
    "  Remove-Item -LiteralPath $temp -Recurse -Force -ErrorAction SilentlyContinue",
    "  Note 'update complete'",
    "} catch {",
    "  if (-not (Test-Path -LiteralPath $target) -and (Test-Path -LiteralPath $aside)) {",
    "    try { Rename-Item -LiteralPath $aside -NewName (Split-Path -Leaf $target) -ErrorAction Stop; Note 'restored old binary after failed update' } catch { Note 'FAILED to restore old binary' }",
    "  }",
    // Keep the download: a later run can retry without fetching 127 MB again.
    '  Note "FAILED: $($_.Exception.Message)"',
    "  exit 1",
    "}",
  ].join("\n");
}

function sha256File(filePath: string): string {
  return createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function sortForRemoval(paths: string[]): string[] {
  return [...new Set(paths)].sort((a, b) => b.length - a.length);
}

function removeDirIfEmpty(dir: string): void {
  try {
    if (fs.existsSync(dir) && fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  } catch {
    /* best effort */
  }
}

function removePathLine(configFile: string, command: string): void {
  if (!fs.existsSync(configFile)) return;
  const lines = fs.readFileSync(configFile, "utf8").split(/\r?\n/);
  fs.writeFileSync(
    configFile,
    `${lines
      .filter((l) => l !== PATH_MARKER && l !== command)
      .join("\n")
      .replace(/\n+$/, "")}\n`,
  );
}

/** Take `dir` out of the Windows user PATH (the counterpart of install.ps1). */
function removeFromWindowsUserPath(dir: string): void {
  const script =
    "$d = $env:CORTEX_REMOVE_DIR; $p = [Environment]::GetEnvironmentVariable('Path','User'); " +
    "if ($p) { [Environment]::SetEnvironmentVariable('Path', (($p -split ';') | Where-Object { $_ -and $_ -ne $d }) -join ';', 'User') }";
  spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
    env: { ...process.env, CORTEX_REMOVE_DIR: dir },
    stdio: "ignore",
  });
}

function formatDryRun(plan: ScriptUninstallPlan, options: ScriptUninstallOptions): string {
  const lines = ["Dry run — would perform:"];
  if (plan.pathCleanup) lines.push(`  remove PATH entry from ${plan.pathCleanup.configFile}`);
  if (plan.windowsPathDir) lines.push(`  remove ${plan.windowsPathDir} from the user PATH`);
  for (const p of plan.removePaths) lines.push(`  remove ${p}`);
  if (options.keepConfig) lines.push("  keep config files");
  if (options.keepData) lines.push("  keep data files");
  return lines.join("\n");
}

async function confirm(prompt: string): Promise<boolean> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    rl.question(`${prompt} [y/N] `, (answer) => {
      rl.close();
      resolve(/^y(es)?$/i.test(answer.trim()));
    });
  });
}

async function applyWindowsUpdate(
  tempDir: string,
  downloadedPath: string,
  context: ScriptInstallContext,
  release: ReleaseDownload,
): Promise<ScriptUpdateRunResult> {
  const metadataPath = getInstallMetadataPath();
  const script = buildWindowsApplyScript(downloadedPath, context.binaryPath, tempDir, metadataPath);

  const scriptPath = path.join(tempDir, "apply-update.ps1");
  fs.writeFileSync(scriptPath, script);

  // The version is recorded by the script, after the swap succeeds. Writing it
  // here is what made a failed update look installed: install.json said 1.1.22
  // while the exe was still 1.1.21, so every later run compared against a
  // version that was never on disk and re-downloaded the same release.
  fs.writeFileSync(
    path.join(tempDir, PENDING_METADATA_NAME),
    `${JSON.stringify({ ...context.metadata, version: release.version, installedAt: new Date().toISOString() }, null, 2)}\n`,
  );

  // -EncodedCommand executes the text directly. A script file can be blocked
  // by an ExecutionPolicy set by Group Policy, which silently leaves the old
  // exe in place while the parent has already printed success.
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  const powershell = process.env.SystemRoot
    ? path.join(process.env.SystemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe")
    : "powershell.exe";
  const child = spawn(
    powershell,
    ["-NoLogo", "-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded],
    { detached: true, windowsHide: true, stdio: "ignore" },
  );
  await new Promise<void>((resolve, reject) => {
    child.once("spawn", () => {
      child.unref();
      resolve();
    });
    child.once("error", reject);
  });

  return {
    success: true,
    output: `Downloaded and verified cortex ${release.version}. Windows will replace the running executable after this Cortex process exits. Close Cortex, wait a few seconds, then start it again. If it still shows the old version, run "where cortex" (it may resolve another copy) and check ${path.join(path.dirname(context.binaryPath), "apply-update.log")}.`,
  };
}

function esc(s: string): string {
  return s.replace(/'/g, "''");
}
