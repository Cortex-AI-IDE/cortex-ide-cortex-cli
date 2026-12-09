import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/**
 * The v1 shared-state contract between Cortex CLI and Cortex Desktop.
 * See SHARED_STATE.md at the workspace root.
 *
 * Files live under `~/.cortex` (`CORTEX_HOME` overrides), are written
 * atomically with mode 0600, and are merged rather than overwritten so an
 * unknown field written by the other client survives a round trip.
 */

export type RemoteChannel = "telegram" | "slack";
export type SecretKind = "botToken" | "appToken";

export interface SharedRemoteFile {
  version: 1;
  telegram?: Record<string, unknown>;
  slack?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface SharedSecretsFile {
  version: 1;
  telegram?: { botToken?: string; [key: string]: unknown };
  slack?: { botToken?: string; appToken?: string; [key: string]: unknown };
  /** Model-provider BYOK keys, shared with Desktop (qwen is stored as alibaba). */
  providers?: Record<string, string>;
  [key: string]: unknown;
}

export interface SharedMcpServerMeta {
  label?: string;
  enabled?: boolean;
}

export interface SharedMcpFile {
  version: 1;
  mcpServers?: Record<string, Record<string, unknown>>;
  cortex?: { servers?: Record<string, SharedMcpServerMeta>; [key: string]: unknown };
  [key: string]: unknown;
}

export interface SharedPreferencesFile {
  version: 1;
  provider?: string;
  model?: string;
  [key: string]: unknown;
}

export interface RemoteLockInfo {
  version: 1;
  channel: RemoteChannel;
  app: string;
  pid: number;
  host: string;
  boot: string;
  acquiredAt: string;
}

export function cortexHome(): string {
  const override = process.env.CORTEX_HOME?.trim();
  return override || path.join(os.homedir(), ".cortex");
}

export function sharedPaths() {
  const home = cortexHome();
  return {
    home,
    remote: path.join(home, "remote.json"),
    secrets: path.join(home, "secrets.json"),
    mcp: path.join(home, "mcp.json"),
    skillsState: path.join(home, "skills_state.json"),
    preferences: path.join(home, "preferences.json"),
    /** Desktop's settings.json; the CLI reads and writes a few nested keys. */
    settings: path.join(home, "settings.json"),
    locks: path.join(home, "locks"),
  };
}

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
}

function readJson<T>(file: string, fallback: T): T {
  try {
    if (!fs.existsSync(file)) return fallback;
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as T;
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(file: string, value: unknown): void {
  ensureDir(path.dirname(file));
  const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
  const payload = `${JSON.stringify(value, null, 2)}\n`;
  fs.writeFileSync(tmp, payload, { encoding: "utf-8", mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    /* the rename already placed the file; a filesystem without POSIX modes
       still holds the content, and the mode is best effort */
  }
}

/** Copy once, before a migration rewrites a legacy file. */
export function backupFile(file: string): string | null {
  if (!fs.existsSync(file)) return null;
  const backup = `${file}.bak-${new Date().toISOString().replace(/[:.]/g, "-")}`;
  try {
    fs.copyFileSync(file, backup);
    return backup;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// remote.json
// ---------------------------------------------------------------------------

function emptyRemote(): SharedRemoteFile {
  return { version: 1, telegram: {}, slack: {} };
}

export function readSharedRemote(): SharedRemoteFile {
  const value = readJson<SharedRemoteFile>(sharedPaths().remote, emptyRemote());
  return {
    ...value,
    version: 1,
    telegram: typeof value.telegram === "object" && value.telegram ? value.telegram : {},
    slack: typeof value.slack === "object" && value.slack ? value.slack : {},
  };
}

/**
 * Merge one channel section. A value of `undefined` removes that key (used to
 * close a pairing code); every other key is written as given.
 */
export function updateSharedRemote(channel: RemoteChannel, patch: Record<string, unknown>): SharedRemoteFile {
  const file = readSharedRemote();
  const current = { ...(file[channel] ?? {}) } as Record<string, unknown>;
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) delete current[key];
    else current[key] = value;
  }
  const next: SharedRemoteFile = { ...file, version: 1, [channel]: current };
  writeJsonAtomic(sharedPaths().remote, next);
  return next;
}

/** Write a whole channel section (migration and settings save paths). */
export function writeSharedRemoteSection(channel: RemoteChannel, section: Record<string, unknown>): SharedRemoteFile {
  return updateSharedRemote(channel, section);
}

// ---------------------------------------------------------------------------
// preferences.json (provider and default model)
// ---------------------------------------------------------------------------

export function readSharedPreferences(): SharedPreferencesFile {
  const value = readJson<SharedPreferencesFile>(sharedPaths().preferences, { version: 1 });
  return { ...value, version: 1 };
}

export function updateSharedPreferences(patch: Record<string, unknown>): SharedPreferencesFile {
  const current = readSharedPreferences();
  const next = { ...current, ...patch, version: 1 as const };
  writeJsonAtomic(sharedPaths().preferences, next);
  return next;
}

// ---------------------------------------------------------------------------
// mcp.json
// ---------------------------------------------------------------------------

export function readSharedMcp(): SharedMcpFile {
  const value = readJson<SharedMcpFile>(sharedPaths().mcp, { version: 1 });
  return {
    ...value,
    version: 1,
    mcpServers: typeof value.mcpServers === "object" && value.mcpServers ? value.mcpServers : {},
    cortex: typeof value.cortex === "object" && value.cortex ? value.cortex : {},
  };
}

export function writeSharedMcp(next: SharedMcpFile): void {
  const current = readSharedMcp();
  writeJsonAtomic(sharedPaths().mcp, {
    ...current,
    ...next,
    version: 1,
    mcpServers: next.mcpServers ?? current.mcpServers ?? {},
    cortex: next.cortex ?? current.cortex ?? {},
  });
}

// ---------------------------------------------------------------------------
// secrets.json and the OS keyring
// ---------------------------------------------------------------------------

function keyringAccount(channel: RemoteChannel, kind: SecretKind): string {
  if (channel === "telegram") return "telegram_api_key";
  return kind === "appToken" ? "slack_app_api_key" : "slack_bot_api_key";
}

function keyringEnabled(): boolean {
  return process.env.CORTEX_DISABLE_KEYRING !== "1";
}

/**
 * A keyring tool may never answer: `security` blocks on a locked or
 * approval-gated macOS keychain, and `secret-tool` blocks with no D-Bus session.
 * These calls were unbounded, so the CLI froze on start and the macOS CI job
 * hung for six hours with orphaned `security` processes until GitHub cancelled
 * it. The keyring is an optimisation over secrets.json, never a requirement, so
 * a tool that misses this budget is treated exactly like one that failed.
 */
const KEYRING_TIMEOUT_MS = 2_000;

function keyringGet(account: string): string | undefined {
  if (!keyringEnabled()) return undefined;
  try {
    if (process.platform === "linux") {
      const out = execFileSync("secret-tool", ["lookup", "service", "cortex", "username", account], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: KEYRING_TIMEOUT_MS,
      });
      return out.trim() || undefined;
    }
    if (process.platform === "darwin") {
      const out = execFileSync("security", ["find-generic-password", "-s", "cortex", "-a", account, "-w"], {
        encoding: "utf-8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: KEYRING_TIMEOUT_MS,
      });
      return out.trim() || undefined;
    }
  } catch {
    /* no keyring, locked keyring, or tool missing */
  }
  return undefined;
}

function keyringSet(account: string, value: string): boolean {
  if (!keyringEnabled()) return false;
  try {
    if (process.platform === "linux") {
      execFileSync("secret-tool", ["store", "--label", `Cortex ${account}`, "service", "cortex", "username", account], {
        input: value,
        stdio: ["pipe", "ignore", "ignore"],
        timeout: KEYRING_TIMEOUT_MS,
      });
      return true;
    }
    if (process.platform === "darwin") {
      execFileSync("security", ["add-generic-password", "-U", "-s", "cortex", "-a", account, "-w", value], {
        stdio: ["ignore", "ignore", "ignore"],
        timeout: KEYRING_TIMEOUT_MS,
      });
      return true;
    }
  } catch {
    /* file fallback below */
  }
  return false;
}

function keyringDelete(account: string): void {
  if (!keyringEnabled()) return;
  try {
    if (process.platform === "linux") {
      execFileSync("secret-tool", ["clear", "service", "cortex", "username", account], {
        stdio: ["ignore", "ignore", "ignore"],
        timeout: KEYRING_TIMEOUT_MS,
      });
    } else if (process.platform === "darwin") {
      execFileSync("security", ["delete-generic-password", "-s", "cortex", "-a", account], {
        stdio: ["ignore", "ignore", "ignore"],
        timeout: KEYRING_TIMEOUT_MS,
      });
    }
  } catch {
    /* absent is fine */
  }
}

export function readSharedSecrets(): SharedSecretsFile {
  const value = readJson<SharedSecretsFile>(sharedPaths().secrets, { version: 1 });
  return { ...value, version: 1 };
}

/**
 * Environment > keyring > secrets.json. Env is handled by the settings getters
 * before this is called; this function covers the other two.
 */
export function readSharedSecret(channel: RemoteChannel, kind: SecretKind): string | undefined {
  const fromKeyring = keyringGet(keyringAccount(channel, kind));
  if (fromKeyring) return fromKeyring;
  const file = readSharedSecrets();
  const section = file[channel] as Record<string, unknown> | undefined;
  const value = section?.[kind];
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

/** Write to the keyring when possible and to the 0600 file as the fallback. */
export function writeSharedSecret(channel: RemoteChannel, kind: SecretKind, value: string): void {
  const clean = value.trim();
  const file = readSharedSecrets();
  const section = { ...((file[channel] as Record<string, unknown> | undefined) ?? {}) };
  section[kind] = clean;
  writeJsonAtomic(sharedPaths().secrets, { ...file, version: 1, [channel]: section });
  keyringSet(keyringAccount(channel, kind), clean);
}

export function clearSharedSecret(channel: RemoteChannel, kind: SecretKind): void {
  const file = readSharedSecrets();
  const section = { ...((file[channel] as Record<string, unknown> | undefined) ?? {}) };
  delete section[kind];
  writeJsonAtomic(sharedPaths().secrets, { ...file, version: 1, [channel]: section });
  keyringDelete(keyringAccount(channel, kind));
}

// ---------------------------------------------------------------------------
// provider API keys (BYOK)
// ---------------------------------------------------------------------------

/** CLI provider id -> Desktop/KeyManager provider name. */
const PROVIDER_KEY_ALIASES: Record<string, string> = {
  qwen: "alibaba",
};

export function providerKeyName(provider: string): string {
  return PROVIDER_KEY_ALIASES[provider] ?? provider;
}

function providerSecrets(file: SharedSecretsFile): Record<string, string> {
  const value = file.providers;
  return value && typeof value === "object" ? (value as Record<string, string>) : {};
}

/**
 * Read a model-provider key the other client may have saved.
 *
 * Keyring first (Desktop writes there), then the 0600 shared file for installs
 * with no keyring available. Only provider names are touched; remote-channel and
 * internal secrets stay separate.
 */
export function readSharedProviderKey(provider: string): string | undefined {
  const name = providerKeyName(provider);
  const fromKeyring = keyringGet(`${name}_api_key`);
  if (fromKeyring && fromKeyring.length >= MIN_PROVIDER_KEY_LENGTH) return fromKeyring;
  const value = providerSecrets(readSharedSecrets())[name];
  return typeof value === "string" && value.trim().length >= MIN_PROVIDER_KEY_LENGTH ? value.trim() : undefined;
}

const MIN_PROVIDER_KEY_LENGTH = 8;

export function writeSharedProviderKey(provider: string, apiKey: string): void {
  const name = providerKeyName(provider);
  const clean = apiKey.trim();
  if (clean.length < MIN_PROVIDER_KEY_LENGTH) return;
  const file = readSharedSecrets();
  const providers = { ...providerSecrets(file), [name]: clean };
  writeJsonAtomic(sharedPaths().secrets, { ...file, version: 1, providers });
  keyringSet(`${name}_api_key`, clean);
}

export function clearSharedProviderKey(provider: string): void {
  const name = providerKeyName(provider);
  const file = readSharedSecrets();
  const providers = { ...providerSecrets(file) };
  delete providers[name];
  writeJsonAtomic(sharedPaths().secrets, { ...file, version: 1, providers });
  keyringDelete(`${name}_api_key`);
}

// ---------------------------------------------------------------------------
// Ownership lock
// ---------------------------------------------------------------------------

const LOCK_STALE_MS = 12 * 60 * 60 * 1000;

function currentBootId(): string {
  try {
    if (process.platform === "linux") {
      return fs.readFileSync("/proc/sys/kernel/random/boot_id", "utf-8").trim();
    }
    if (process.platform === "darwin") {
      return execFileSync("sysctl", ["-n", "kern.boottime"], {
        encoding: "utf-8",
        timeout: KEYRING_TIMEOUT_MS,
      }).trim();
    }
  } catch {
    /* unknown boot */
  }
  return "unknown";
}

function pidAlive(pid: number): boolean {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

function lockPath(channel: RemoteChannel): string {
  return path.join(sharedPaths().locks, `${channel}.lock`);
}

export function readRemoteLock(channel: RemoteChannel): RemoteLockInfo | null {
  const value = readJson<RemoteLockInfo | null>(lockPath(channel), null);
  return value && typeof value === "object" ? value : null;
}

function isLockLive(lock: RemoteLockInfo, now: number): boolean {
  const host = os.hostname();
  if (lock.host !== host) {
    const at = Date.parse(lock.acquiredAt);
    return Number.isFinite(at) && now - at < LOCK_STALE_MS;
  }
  if (lock.boot !== "unknown" && lock.boot !== currentBootId()) return false;
  return pidAlive(lock.pid);
}

/** True when this process, as this app, still owns the channel. */
export function ownsRemoteLock(channel: RemoteChannel, app: string): boolean {
  const lock = readRemoteLock(channel);
  return Boolean(
    lock && lock.channel === channel && lock.app === app && lock.host === os.hostname() && lock.pid === process.pid,
  );
}

export type AcquireResult = { ok: true; lock: RemoteLockInfo } | { ok: false; holder: RemoteLockInfo };

/**
 * First process to start owns the channel. A dead pid, a rebooted host or a
 * 12-hour-old foreign lock is reclaimed; `force` takes over a live lock (the
 * previous owner notices on its next ownership check and stops).
 */
export function acquireRemoteLock(
  channel: RemoteChannel,
  app: string,
  options: { force?: boolean; now?: number } = {},
): AcquireResult {
  const now = options.now ?? Date.now();
  const existing = readRemoteLock(channel);
  const ours =
    existing &&
    existing.channel === channel &&
    existing.app === app &&
    existing.host === os.hostname() &&
    existing.pid === process.pid;
  if (existing && ours) {
    // Re-entrant: the same process restarted its bridge; refresh and keep it.
    const renewed: RemoteLockInfo = { ...existing, acquiredAt: new Date(now).toISOString() };
    writeJsonAtomic(lockPath(channel), renewed);
    return { ok: true, lock: renewed };
  }
  if (existing && !options.force && isLockLive(existing, now)) {
    return { ok: false, holder: existing };
  }

  const lock: RemoteLockInfo = {
    version: 1,
    channel,
    app,
    pid: process.pid,
    host: os.hostname(),
    boot: currentBootId(),
    acquiredAt: new Date(now).toISOString(),
  };
  writeJsonAtomic(lockPath(channel), lock);
  return { ok: true, lock };
}

export function releaseRemoteLock(channel: RemoteChannel, app: string): void {
  const existing = readRemoteLock(channel);
  if (!existing) return;
  if (existing.pid !== process.pid || existing.host !== os.hostname() || existing.app !== app) return;
  try {
    fs.rmSync(lockPath(channel), { force: true });
  } catch {
    /* another process already took over */
  }
}
