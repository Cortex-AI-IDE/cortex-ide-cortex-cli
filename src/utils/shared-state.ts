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
 *
 * Concurrency decision (last-writer-wins): the update* helpers read, merge,
 * and atomically rename. The rename prevents a torn/corrupt file, but there
 * is no cross-process lock, so two clients writing the same file at once can
 * lose one side's keys (the later rename wins). This is accepted for the
 * shared CLI/Desktop settings: writes are rare, human-driven, and per-field
 * merges mean a lost update only drops the other client's concurrent edit to
 * the same file, never corrupts it. A file lock would add deadlock/timeout
 * surface across two independent apps for a negligible real-world gain.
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
    /** Which regional server each saved key belongs to (by key fingerprint, never the key). */
    endpoints: path.join(home, "endpoints.json"),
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

/**
 * Linux has no keyring command that is always installed: `secret-tool` comes
 * from libsecret-tools, which many desktops leave out. Desktop reaches the same
 * Secret Service store through Python's keyring library, so the CLI needs a
 * route that works without secret-tool too: libsecret through the system
 * Python's GObject bindings, which GNOME installs. Items use the attributes both
 * apps share: service=cortex, username=<name>_api_key.
 */
const PY_SECRET = `
import sys
try:
    import gi
    gi.require_version("Secret", "1")
    from gi.repository import Secret
except Exception:
    sys.exit(3)
schema = Secret.Schema.new("org.freedesktop.Secret.Generic", Secret.SchemaFlags.DONT_MATCH_NAME,
    {"service": Secret.SchemaAttributeType.STRING, "username": Secret.SchemaAttributeType.STRING})
op, account = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else ""
attrs = {"service": "cortex", "username": account}
if op == "all":
    import json
    flags = Secret.SearchFlags.ALL | Secret.SearchFlags.LOAD_SECRETS | Secret.SearchFlags.UNLOCK
    found = {}
    for item in Secret.password_search_sync(schema, {"service": "cortex"}, flags, None):
        name = item.get_attributes().get("username", "")
        value = item.get_secret()
        if name.endswith("_api_key") and value is not None:
            found[name] = value.get_text() or ""
    sys.stdout.write(json.dumps(found))
elif op == "get":
    sys.stdout.write(Secret.password_lookup_sync(schema, attrs, None) or "")
elif op == "set":
    ok = Secret.password_store_sync(schema, attrs, Secret.COLLECTION_DEFAULT, "Cortex " + account, sys.stdin.read(), None)
    sys.exit(0 if ok else 1)
elif op == "del":
    Secret.password_clear_sync(schema, attrs, None)
`;

/** Exit code of PY_SECRET when this Python has no libsecret bindings. */
const PY_SECRET_UNAVAILABLE = 3;

type LinuxKeyring = "secret-tool" | "python" | "none";
let linuxKeyring: LinuxKeyring | undefined;
let linuxPython = "python3";

function findOnPath(command: string): string | undefined {
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) {
    if (!dir) continue;
    const candidate = path.join(dir, command);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {
      /* not here */
    }
  }
  return undefined;
}

function linuxBackend(): LinuxKeyring {
  if (linuxKeyring) return linuxKeyring;
  if (findOnPath("secret-tool")) {
    linuxKeyring = "secret-tool";
  } else {
    // The system interpreter carries the distro's GObject bindings; a python3
    // earlier on PATH (a virtualenv, pyenv) usually does not.
    const system = "/usr/bin/python3";
    const python = fs.existsSync(system) ? system : findOnPath("python3");
    linuxPython = python ?? "python3";
    linuxKeyring = python ? "python" : "none";
  }
  return linuxKeyring;
}

/** Run PY_SECRET; a Python without libsecret turns the route off for this process. */
function runPySecret(op: "all" | "get" | "set" | "del", account: string, input?: string): string {
  try {
    return execFileSync(linuxPython, ["-I", "-c", PY_SECRET, op, account], {
      encoding: "utf-8",
      input: input ?? "",
      stdio: ["pipe", "pipe", "ignore"],
      timeout: KEYRING_TIMEOUT_MS,
    });
  } catch (error) {
    if ((error as { status?: number }).status === PY_SECRET_UNAVAILABLE) linuxKeyring = "none";
    throw error;
  }
}

/**
 * Lookups spawn a process, and the settings getters ask for a key many times a
 * turn. A short cache keeps that to one spawn per key while still picking up a
 * key Desktop added or removed within half a minute.
 */
const KEYRING_CACHE_MS = 30_000;
const keyringCache = new Map<string, { value: string | undefined; at: number }>();

function keyringLookup(account: string): string | undefined {
  try {
    if (process.platform === "linux") {
      const backend = linuxBackend();
      if (backend === "secret-tool") {
        const out = execFileSync("secret-tool", ["lookup", "service", "cortex", "username", account], {
          encoding: "utf-8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: KEYRING_TIMEOUT_MS,
        });
        return out.trim() || undefined;
      }
      if (backend === "python") return runPySecret("get", account).trim() || undefined;
      return undefined;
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

/**
 * One Python start costs about 80 ms, and the model picker asks for every
 * provider's key, so the Python route loads all of Cortex's keys in one call.
 */
let pythonLoadedAt = 0;

function refreshFromPython(): boolean {
  let found: Record<string, string>;
  try {
    found = JSON.parse(runPySecret("all", "") || "{}") as Record<string, string>;
  } catch {
    return false;
  }
  const at = Date.now();
  pythonLoadedAt = at;
  for (const account of keyringCache.keys()) {
    if (!(account in found)) keyringCache.set(account, { value: undefined, at });
  }
  for (const [account, value] of Object.entries(found)) {
    keyringCache.set(account, { value: value.trim() || undefined, at });
  }
  return true;
}

function keyringGet(account: string): string | undefined {
  if (!keyringEnabled()) return undefined;
  const cached = keyringCache.get(account);
  if (cached && Date.now() - cached.at < KEYRING_CACHE_MS) return cached.value;
  if (process.platform === "linux" && linuxBackend() === "python") {
    // A fresh full load that did not list this account means it is not stored.
    const fresh = Date.now() - pythonLoadedAt < KEYRING_CACHE_MS || refreshFromPython();
    if (fresh) {
      const entry = keyringCache.get(account);
      if (entry && Date.now() - entry.at < KEYRING_CACHE_MS) return entry.value;
      keyringCache.set(account, { value: undefined, at: pythonLoadedAt });
      return undefined;
    }
  }
  const value = keyringLookup(account);
  keyringCache.set(account, { value, at: Date.now() });
  return value;
}

/** True only when the value was stored and reads back from the store itself. */
function keyringSet(account: string, value: string): boolean {
  if (!keyringEnabled()) return false;
  try {
    if (process.platform === "linux") {
      const backend = linuxBackend();
      if (backend === "secret-tool") {
        execFileSync(
          "secret-tool",
          ["store", "--label", `Cortex ${account}`, "service", "cortex", "username", account],
          { input: value, stdio: ["pipe", "ignore", "ignore"], timeout: KEYRING_TIMEOUT_MS },
        );
      } else if (backend === "python") {
        runPySecret("set", account, value);
      } else {
        return false;
      }
    } else if (process.platform === "darwin") {
      execFileSync("security", ["add-generic-password", "-U", "-s", "cortex", "-a", account, "-w", value], {
        stdio: ["ignore", "ignore", "ignore"],
        timeout: KEYRING_TIMEOUT_MS,
      });
    } else {
      return false;
    }
  } catch {
    keyringCache.delete(account);
    return false;
  }
  const stored = keyringLookup(account) === value;
  keyringCache.set(account, { value: stored ? value : undefined, at: Date.now() });
  return stored;
}

function keyringDelete(account: string): void {
  if (!keyringEnabled()) return;
  keyringCache.set(account, { value: undefined, at: Date.now() });
  try {
    if (process.platform === "linux") {
      const backend = linuxBackend();
      if (backend === "secret-tool") {
        execFileSync("secret-tool", ["clear", "service", "cortex", "username", account], {
          stdio: ["ignore", "ignore", "ignore"],
          timeout: KEYRING_TIMEOUT_MS,
        });
      } else if (backend === "python") {
        runPySecret("del", account);
      }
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

/** Keyring first, as Desktop does; the 0600 file holds it only when no keyring took it. */
export function writeSharedSecret(channel: RemoteChannel, kind: SecretKind, value: string): void {
  const clean = value.trim();
  const stored = keyringSet(keyringAccount(channel, kind), clean);
  const file = readSharedSecrets();
  const section = { ...((file[channel] as Record<string, unknown> | undefined) ?? {}) };
  if (stored) {
    if (!(kind in section)) return;
    delete section[kind];
  } else {
    section[kind] = clean;
  }
  writeJsonAtomic(sharedPaths().secrets, { ...file, version: 1, [channel]: section });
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
  const stored = keyringSet(`${name}_api_key`, clean);
  const file = readSharedSecrets();
  const providers = { ...providerSecrets(file) };
  if (stored) {
    if (!(name in providers)) return;
    delete providers[name];
  } else {
    providers[name] = clean;
  }
  writeJsonAtomic(sharedPaths().secrets, { ...file, version: 1, providers });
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

// ---------------------------------------------------------------------------
// endpoints.json: the server a key was found to work on
// ---------------------------------------------------------------------------

interface SharedEndpointsFile {
  version: 1;
  /** "<provider>:<fingerprint>" -> base URL. Provider uses Desktop's names (alibaba, mimo). */
  keys?: Record<string, { baseUrl: string; checkedAt: string }>;
  [key: string]: unknown;
}

export function readSharedEndpoint(entry: string): string | undefined {
  const file = readJson<SharedEndpointsFile>(sharedPaths().endpoints, { version: 1 });
  const value = file.keys?.[entry]?.baseUrl;
  return typeof value === "string" && value.startsWith("https://") ? value : undefined;
}

export function writeSharedEndpoint(entry: string, baseUrl: string): void {
  const file = readJson<SharedEndpointsFile>(sharedPaths().endpoints, { version: 1 });
  const keys = { ...(file.keys ?? {}), [entry]: { baseUrl, checkedAt: new Date().toISOString() } };
  writeJsonAtomic(sharedPaths().endpoints, { ...file, version: 1, keys });
}
