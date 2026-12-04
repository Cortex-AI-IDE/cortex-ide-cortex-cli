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

  const normalizedCurrent = semverValid(currentVersion);
  if (!normalizedCurrent) {
    return { success: false, output: `Cannot update: current version "${currentVersion}" is invalid.` };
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
    // Counted download first, GitHub directly if cortex-ide.app fails. The
    // checksum below comes from GitHub either way.
    const counted = countedDownloadUrl(release.asset.name, release.version);
    try {
      if (!counted) throw new Error("not counted");
      await downloadBinary(counted, downloadedPath, { onProgress: options.onProgress });
    } catch {
      await downloadBinary(release.asset.browser_download_url, downloadedPath, { onProgress: options.onProgress });
    }

    const checksumsText = await downloadText(release.checksums.browser_download_url);
    const expectedHash = parseChecksumsFile(checksumsText).get(release.asset.name);
    if (!expectedHash) return { success: false, output: `Missing checksum for ${release.asset.name}.` };

    if (sha256File(downloadedPath) !== expectedHash) {
      return { success: false, output: `Checksum mismatch for ${release.asset.name}; aborting.` };
    }

    fs.mkdirSync(path.dirname(context.binaryPath), { recursive: true, mode: 0o700 });

    if (process.platform === "win32") {
      handedToWindowsScript = true;
      return applyWindowsUpdate(tempDir, downloadedPath, context, release);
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
 * the file to a detached script that waits for the process to exit. That script
 * also deletes the temp dir: the parent returns before it finishes, so it could
 * never clean up itself and every Windows update leaked ~127 MB.
 */
export function buildWindowsApplyScript(downloadedPath: string, binaryPath: string, tempDir: string): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    "Start-Sleep -Seconds 2",
    `Move-Item -LiteralPath '${esc(downloadedPath)}' -Destination '${esc(binaryPath)}' -Force`,
    "Start-Sleep -Seconds 1",
    `Remove-Item -LiteralPath '${esc(tempDir)}' -Recurse -Force -ErrorAction SilentlyContinue`,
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

function applyWindowsUpdate(
  tempDir: string,
  downloadedPath: string,
  context: ScriptInstallContext,
  release: ReleaseDownload,
): ScriptUpdateRunResult {
  const script = buildWindowsApplyScript(downloadedPath, context.binaryPath, tempDir);

  const scriptPath = path.join(tempDir, "apply-update.ps1");
  fs.writeFileSync(scriptPath, script);

  saveScriptInstallMetadata({ ...context.metadata, version: release.version, installedAt: new Date().toISOString() });

  const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", scriptPath], {
    detached: true,
    windowsHide: true,
    stdio: "ignore",
  });
  child.unref();

  return { success: true, output: `Updated to cortex ${release.version}. Restart the CLI to use the new version.` };
}

function esc(s: string): string {
  return s.replace(/'/g, "''");
}
