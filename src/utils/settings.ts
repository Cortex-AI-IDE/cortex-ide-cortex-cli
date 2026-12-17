import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { HooksConfig } from "../hooks/types";
import { getEffectiveReasoningEffort, getModelIds, normalizeModelId } from "../llm/models";
import type {
  LspBuiltInServerId,
  LspBuiltInServerSettings,
  LspCustomServerConfig,
  LspSettings,
  NormalizedLspSettings,
} from "../lsp/types";
import { modelsForProvider, providerForModel } from "../providers/catalog";
import { dynamicKeyEnvName, getDynamicProvider, parseDynamicModelId } from "../providers/dynamic";
import {
  DEFAULT_PROVIDER_ID,
  getDefaultModelForProvider,
  PROVIDER_IDS,
  PROVIDER_REGISTRY,
  type ProviderId,
  resolveProviderId,
} from "../providers/registry";
import type { AgentMode, ReasoningEffort } from "../types/index";
import { isProjectMcpServerApproved } from "./mcp-trust";
import {
  clearSharedSecret,
  readSharedMcp,
  readSharedPreferences,
  readSharedProviderKey,
  readSharedRemote,
  readSharedSecret,
  sharedPaths,
  updateSharedPreferences,
  updateSharedRemote,
  writeSharedMcp,
  writeSharedProviderKey,
  writeSharedSecret,
} from "./shared-state";
import { isShuruSandboxSupported } from "./workspace-trust";

export type TelegramStreamingMode = "off" | "partial";
export type SandboxMode = "off" | "shuru";
const DEFAULT_LSP_SETTINGS: NormalizedLspSettings = {
  enabled: true,
  tool: true,
  autoInstall: false,
  startupTimeoutMs: 30_000,
  diagnosticsDebounceMs: 200,
  builtins: {},
  servers: [],
};

export interface SandboxSecretConfig {
  name: string;
  fromEnv: string;
  hosts: string[];
}

export interface SandboxSettings {
  allowNet?: boolean;
  allowedHosts?: string[];
  ports?: string[];
  cpus?: number;
  memory?: number;
  diskSize?: number;
  secrets?: SandboxSecretConfig[];
  from?: string;
  allowEphemeralInstall?: boolean;
  guestWorkdir?: string;
  syncHostWorkspace?: boolean;
  verifyBaseFrom?: string;
  shellInit?: string[];
  hostBrowserCommandsOnHost?: boolean;
}

export interface TelegramAudioInputSettings {
  /** Enable Telegram voice/audio transcription before sending text to the agent. Default: true. */
  enabled?: boolean;
  /**
   * Language code (e.g. `ml`, `en`, `auto`) for voice notes, transcribed by the
   * Cortex server. Unset follows the languages chosen on the account's Voice
   * input page (one -> that one, several -> auto, none -> English).
   */
  language?: string;
}

export interface TelegramSettings {
  botToken?: string;
  approvedUserIds?: number[];
  sessionsByUserId?: Record<string, string>;
  /** Live preview while generating. Default: partial (send + edit). Use `off` for buffer-then-send only. */
  streaming?: TelegramStreamingMode;
  /** Send `typing` chat action on an interval while the agent runs. Default: true. */
  typingIndicator?: boolean;
  /** Reserved: Bot API `sendMessageDraft` for private DMs (not implemented yet). */
  nativeDrafts?: boolean;
  audioInput?: TelegramAudioInputSettings;
  /** The open pairing code, shown in the CLI and sent from the phone as `/pair CODE` (as in Desktop). */
  pairing?: TelegramPairingCode;
  /** How long a new pairing code stays valid, in ms. Default: 24 hours. */
  pairingValidForMs?: number;
  /** New pairing codes keep working after the first pairing. Default: false. */
  pairingReusable?: boolean;
  /** Run plain text from the paired chat as a prompt. Default: true. */
  allowPrompts?: boolean;
  /** Messages about runs started in the terminal. */
  notifications?: TelegramNotificationSettings;
}

export interface TelegramPairingCode {
  code: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  /** Keep working after the first pairing, until it expires. */
  reusable: boolean;
  /** Wrong-code counter for the brute-force throttle. */
  failedAttempts?: number;
  /** Epoch milliseconds; pairing is locked until then. */
  lockedUntil?: number;
}

export interface TelegramNotificationSettings {
  /** Master switch. Default: false. */
  enabled?: boolean;
  runStarted?: boolean;
  runFinished?: boolean;
  /** Append the final answer (capped) to the finished message. */
  includeAnswer?: boolean;
  runFailed?: boolean;
  /** Hold back run reports between two local times ("HH:MM"); a window may cross midnight. */
  quietHours?: { enabled?: boolean; from?: string; to?: string };
}

export type SlackStreamingMode = "off" | "partial";

/**
 * Slack remote control, the second channel beside Telegram (Desktop 3.0.85).
 *
 * Desktop keeps both tokens in the OS keyring; the CLI has no keyring, so they
 * live in `user-settings.json` exactly like the Telegram bot token. Slack needs
 * two: the bot token (`xoxb-`) to post, and the app token (`xapp-`) to open
 * Socket Mode.
 */
export interface SlackSettings {
  botToken?: string;
  appToken?: string;
  /** Slack user ids (`U…`) allowed to prompt this computer. */
  approvedUserIds?: string[];
  /** The DM channel id (`D…`) per approved user, needed to post from the terminal. */
  dmByUserId?: Record<string, string>;
  sessionsByUserId?: Record<string, string>;
  /** Live preview while generating. Default: partial (send + edit). */
  streaming?: SlackStreamingMode;
  /** The open pairing code, sent from Slack as `pair CODE`. */
  pairing?: SlackPairingCode;
  /** How long a new pairing code stays valid, in ms. Default: 24 hours. */
  pairingValidForMs?: number;
  /** New pairing codes keep working after the first pairing. Default: false. */
  pairingReusable?: boolean;
  /** Run plain text from the paired DM as a prompt. Default: true. */
  allowPrompts?: boolean;
  /** Run reports, with the same shape as Telegram's. */
  notifications?: TelegramNotificationSettings;
  /** Transcribe audio clips sent to the DM, as Telegram does for voice notes. */
  audioInput?: SlackAudioInputSettings;
}

export interface SlackAudioInputSettings {
  /** Transcribe Slack voice/audio clips before running them. Default: true. */
  enabled?: boolean;
  /**
   * Language code (`ml`, `en`, `auto`) for the Cortex server. Unset follows
   * the languages chosen on the account's Voice input page.
   */
  language?: string;
}

export interface SlackPairingCode {
  code: string;
  /** Epoch milliseconds. */
  expiresAt: number;
  /** Keep working after the first pairing, until it expires. */
  reusable: boolean;
  /** Wrong-code counter for the brute-force throttle. */
  failedAttempts?: number;
  /** Epoch milliseconds; pairing is locked until then. */
  lockedUntil?: number;
}

export type McpRemoteTransport = "http" | "sse";

export interface McpServerConfig {
  id: string;
  label: string;
  enabled: boolean;
  transport: McpRemoteTransport | "stdio";
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export interface McpSettings {
  servers?: McpServerConfig[];
}

export interface CustomSubagentConfig {
  name: string;
  model: string;
  instruction: string;
}

const RESERVED_SUBAGENT_NAMES = new Set([
  "general",
  "explore",
  "vision",
  "verify",
  "verify-detect",
  "verify-manifest",
  "computer",
]);

export function isReservedSubagentName(name: string): boolean {
  return RESERVED_SUBAGENT_NAMES.has(name.trim().toLowerCase());
}

export function parseSubAgentsRawList(raw: unknown): CustomSubagentConfig[] {
  if (!Array.isArray(raw)) return [];

  // The server catalogue is the source of truth, so accept a model from any
  // provider's list, not just the currently active one.
  const validModels = new Set([
    ...getModelIds(),
    ...PROVIDER_IDS.flatMap((id) => modelsForProvider(id).map((m) => m.id)),
  ]);
  const seen = new Set<string>();
  const agents: CustomSubagentConfig[] = [];

  for (const item of raw) {
    if (!item || typeof item !== "object") continue;

    const entry = item as Record<string, unknown>;
    const name = typeof entry.name === "string" ? entry.name.trim() : "";
    const model = typeof entry.model === "string" ? normalizeModelId(entry.model) : "";
    const instruction = typeof entry.instruction === "string" ? entry.instruction : "";

    if (!name || isReservedSubagentName(name) || !validModels.has(model)) {
      continue;
    }

    const dedupeKey = name.toLowerCase();
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);

    agents.push({ name, model, instruction });
  }

  return agents;
}

export function loadValidSubAgents(): CustomSubagentConfig[] {
  return parseSubAgentsRawList(loadUserSettings().subAgents);
}

export interface ProviderCredentials {
  apiKey?: string;
  baseURL?: string;
  /** The model last picked for this provider, so switching providers keeps each one's choice. */
  model?: string;
}

export interface UserSettings {
  apiKey?: string;
  provider?: string;
  providers?: Partial<Record<ProviderId, ProviderCredentials>>;
  /** Keys for server-defined providers, by slug (Desktop: KeyManager "dyn_<slug>"). */
  dynamicProviders?: Record<string, { apiKey?: string }>;
  defaultModel?: string;
  /** `/theme` choice, an id from ui/theme.ts THEME_OPTIONS. */
  colorTheme?: string;
  /** `false` turns off UI motion (fades, shimmer, spinner movement). Unset means on. */
  animations?: boolean;
  recapsEnabled?: boolean;
  resumeLatest?: boolean;
  sandboxMode?: SandboxMode;
  sandbox?: SandboxSettings;
  lsp?: LspSettings;
  reasoningEffortByModel?: Record<string, ReasoningEffort>;
  telegram?: TelegramSettings;
  slack?: SlackSettings;
  mcp?: McpSettings;
  subAgents?: CustomSubagentConfig[];
  hooks?: HooksConfig;
  modeModels?: Partial<Record<AgentMode, string>>;
}

export interface ProjectSettings {
  provider?: string;
  model?: string;
  sandboxMode?: SandboxMode;
  sandbox?: SandboxSettings;
  lsp?: LspSettings;
}

const USER_DIR = path.join(os.homedir(), ".cortex", "cli");
const USER_SETTINGS_PATH = path.join(USER_DIR, "user-settings.json");

function ensureDir(dir: string): void {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function readJson<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf-8")) as T;
  } catch {
    return null;
  }
}

/**
 * Cached user settings.
 *
 * `loadUserSettings()` is called dozens of times per turn (provider, key, model,
 * theme, telegram, mcp, hooks...), and each call did a synchronous `stat` plus
 * `readFileSync` of the same JSON file. A sync stat under the home directory is
 * slow enough to show as input lag on the render path, so the cache exists. It
 * is keyed on the file's mtime and size, so an edit made by another process (or
 * by hand) is still picked up on the next read.
 */
let settingsCache: { mtimeMs: number; size: number; value: UserSettings } | null = null;

function readUserSettingsFile(): UserSettings {
  try {
    const stats = fs.statSync(USER_SETTINGS_PATH);
    const cached = settingsCache;
    if (cached && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size) {
      return cached.value;
    }
    const value = JSON.parse(fs.readFileSync(USER_SETTINGS_PATH, "utf-8")) as UserSettings;
    settingsCache = { mtimeMs: stats.mtimeMs, size: stats.size, value };
    return value;
  } catch {
    // Missing or unreadable: behave like the old readJson did and report no
    // settings.
    settingsCache = null;
    return {};
  }
}

function writeJson(filePath: string, data: unknown): void {
  ensureDir(path.dirname(filePath));
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), { mode: 0o600 });
  // File timestamps can be coarse enough to make a same-tick rewrite look
  // unchanged, so drop the cache whenever the settings file itself is written.
  if (filePath === USER_SETTINGS_PATH) settingsCache = null;
}

/**
 * First v1 run: seed ~/.cortex/remote.json and secrets.json from the CLI's
 * legacy user-settings.json. Runs once per process; a missing or damaged
 * shared file must never stop the CLI from starting.
 */
let sharedMigrationDone = false;
function migrateCliStateToShared(): void {
  if (sharedMigrationDone) return;
  sharedMigrationDone = true;
  try {
    if (fs.existsSync(sharedPaths().remote)) return;
    const legacy = readUserSettingsFile();
    for (const channel of ["telegram", "slack"] as const) {
      const source = legacy[channel] as Record<string, unknown> | undefined;
      if (!source) continue;
      const section: Record<string, unknown> = { ...source };
      const botToken = typeof section.botToken === "string" ? section.botToken : "";
      const appToken = typeof section.appToken === "string" ? section.appToken : "";
      delete section.botToken;
      delete section.appToken;
      if (channel === "telegram" && !section.primaryChatId) {
        const first = Array.isArray(section.approvedUserIds) ? section.approvedUserIds[0] : undefined;
        if (first !== undefined) section.primaryChatId = String(first);
      }
      if (channel === "slack" && !section.primaryChatId) {
        const map = section.dmByUserId as Record<string, string> | undefined;
        const first = map ? Object.values(map)[0] : undefined;
        if (first) section.primaryChatId = first;
      }
      updateSharedRemote(channel, section);
      if (botToken) writeSharedSecret(channel, "botToken", botToken);
      if (appToken) writeSharedSecret(channel, "appToken", appToken);
    }
  } catch {
    /* shared state is an enhancement; never block the CLI on it */
  }
}

/**
 * Set the CLI's `notifications`/`allowPrompts` to what the section resolves
 * to, Desktop's names first. Callers save whole sections back, so a stale CLI
 * copy would otherwise overwrite a newer choice made in Desktop.
 */
function alignRemoteNames<T extends TelegramSettings | SlackSettings>(section: T): T {
  return {
    ...section,
    notifications: { ...section.notifications, ...resolveRemoteNotifySettings(section) },
    allowPrompts: remotePromptsAllowed(section),
  };
}

function mergeSharedRemote(legacy: UserSettings): UserSettings {
  try {
    const shared = readSharedRemote();
    const telegram = shared.telegram ?? {};
    const slack = shared.slack ?? {};
    if (Object.keys(telegram).length === 0 && Object.keys(slack).length === 0) return legacy;
    return {
      ...legacy,
      telegram: alignRemoteNames({ ...legacy.telegram, ...(telegram as UserSettings["telegram"]) }),
      slack: alignRemoteNames({ ...legacy.slack, ...(slack as UserSettings["slack"]) }),
    };
  } catch {
    return legacy;
  }
}

export function loadUserSettings(): UserSettings {
  migrateCliStateToShared();
  return mergeSharedRemote(readUserSettingsFile());
}

export function saveUserSettings(partial: Partial<UserSettings>): void {
  const current = loadUserSettings();
  const next: UserSettings = {
    ...current,
    ...partial,
    ...(partial.apiKey !== undefined ? { apiKey: partial.apiKey } : {}),
    ...(partial.defaultModel !== undefined ? { defaultModel: normalizeModelId(partial.defaultModel) } : {}),
    ...(partial.sandboxMode !== undefined ? { sandboxMode: normalizeSandboxMode(partial.sandboxMode) } : {}),
    ...(partial.reasoningEffortByModel !== undefined
      ? {
          reasoningEffortByModel: Object.fromEntries(
            Object.entries(partial.reasoningEffortByModel).map(([modelId, effort]) => [
              normalizeModelId(modelId),
              effort,
            ]),
          ),
        }
      : {}),
    ...(partial.telegram !== undefined
      ? {
          telegram: {
            ...current.telegram,
            ...partial.telegram,
            audioInput: {
              ...current.telegram?.audioInput,
              ...partial.telegram?.audioInput,
            },
            sessionsByUserId: {
              ...current.telegram?.sessionsByUserId,
              ...partial.telegram?.sessionsByUserId,
            },
          },
        }
      : {}),
    ...(partial.slack !== undefined
      ? {
          slack: {
            ...current.slack,
            ...partial.slack,
            audioInput: {
              ...current.slack?.audioInput,
              ...partial.slack?.audioInput,
            },
            sessionsByUserId: {
              ...current.slack?.sessionsByUserId,
              ...partial.slack?.sessionsByUserId,
            },
            // A map supplied by the caller replaces the old one: unpair sends
            // {}, and spreading that into the old map left every entry behind.
            dmByUserId: partial.slack?.dmByUserId !== undefined ? partial.slack.dmByUserId : current.slack?.dmByUserId,
          },
        }
      : {}),
    ...(partial.mcp !== undefined
      ? {
          mcp: {
            ...current.mcp,
            ...partial.mcp,
            servers: partial.mcp.servers ?? current.mcp?.servers ?? [],
          },
        }
      : {}),
    ...(partial.subAgents !== undefined
      ? {
          subAgents: partial.subAgents.map((agent) => ({
            ...agent,
            model: normalizeModelId(agent.model),
          })),
        }
      : {}),
    ...(partial.sandbox !== undefined
      ? { sandbox: normalizeSandboxSettings({ ...current.sandbox, ...partial.sandbox }) }
      : {}),
    ...(partial.lsp !== undefined
      ? {
          lsp: mergeLspSettings(current.lsp, partial.lsp),
        }
      : {}),
  };

  syncRemoteToShared(partial, next);
  syncPreferencesToShared(partial, next);
  writeJson(USER_SETTINGS_PATH, next);
}

/** Provider and default model are shared so Desktop and the CLI open the same one. */
function syncPreferencesToShared(partial: Partial<UserSettings>, next: UserSettings): void {
  if (partial.provider === undefined && partial.defaultModel === undefined && partial.providers === undefined) return;
  const provider = partial.provider ?? next.provider;
  const providerId = provider as ProviderId | undefined;
  const model =
    partial.defaultModel ??
    (providerId ? partial.providers?.[providerId]?.model : undefined) ??
    (providerId ? next.providers?.[providerId]?.model : undefined);
  try {
    updateSharedPreferences({
      ...(provider ? { provider } : {}),
      ...(model ? { model: normalizeModelId(model) } : {}),
    });
  } catch {
    /* shared state must never block a local save */
  }
}

/**
 * Route a Telegram/Slack settings change into the shared store, splitting the
 * tokens into secrets.json (the shared file never holds them in remote.json).
 * Desktop reads the same files, so a pairing or toggle in the CLI is visible
 * there without a restart.
 */
function syncRemoteToShared(partial: Partial<UserSettings>, next: UserSettings): void {
  for (const channel of ["telegram", "slack"] as const) {
    const explicit = partial[channel] as Record<string, unknown> | undefined;
    if (explicit === undefined) continue;
    try {
      const section = { ...((next[channel] as Record<string, unknown> | undefined) ?? {}) };
      const local = { ...((next[channel] as Record<string, unknown> | undefined) ?? {}) };
      for (const key of ["botToken", "appToken"] as const) {
        const value = explicit[key];
        if (typeof value === "string" && value.trim()) writeSharedSecret(channel, key, value);
        else if (value !== undefined) clearSharedSecret(channel, key);
        delete section[key];
        // The token now lives in the OS store (or secrets.json when there is no
        // store), so the 0600 settings file must not keep a second plaintext copy.
        // Only dropped after the write above: if it threw, the copy stays put and
        // the next read still finds the token.
        delete local[key];
      }
      (next as unknown as Record<string, unknown>)[channel] = local;
      if (channel === "telegram") {
        const approved = section.approvedUserIds;
        if (Array.isArray(approved) && approved[0] !== undefined) section.primaryChatId = String(approved[0]);
      } else {
        const map = section.dmByUserId as Record<string, string> | undefined;
        const first = map ? Object.values(map)[0] : undefined;
        if (first) section.primaryChatId = first;
      }
      Object.assign(section, desktopRemoteFields(explicit, section));
      // An explicit undefined closes a pairing code in the shared file.
      for (const [key, value] of Object.entries(explicit)) {
        if (value === undefined) section[key] = undefined;
      }
      updateSharedRemote(channel, section);
    } catch {
      /* shared state must never block a local save */
    }
  }
}

export function loadProjectSettings(): ProjectSettings {
  const projectPath = path.join(process.cwd(), ".cortex", "cli", "settings.json");
  return readJson<ProjectSettings>(projectPath) || {};
}

export function saveProjectSettings(partial: Partial<ProjectSettings>): void {
  const projectPath = path.join(process.cwd(), ".cortex", "cli", "settings.json");
  const current = loadProjectSettings();
  writeJson(projectPath, {
    ...current,
    ...partial,
    ...(partial.model !== undefined ? { model: normalizeModelId(partial.model) } : {}),
    ...(partial.sandboxMode !== undefined ? { sandboxMode: normalizeSandboxMode(partial.sandboxMode) } : {}),
    ...(partial.sandbox !== undefined
      ? { sandbox: normalizeSandboxSettings({ ...current.sandbox, ...partial.sandbox }) }
      : {}),
    ...(partial.lsp !== undefined
      ? {
          lsp: mergeLspSettings(current.lsp, partial.lsp),
        }
      : {}),
  });
}

/**
 * Move one provider key into the shared secret store and verify it landed.
 *
 * The store is the OS keyring, with the 0600 `~/.cortex/secrets.json` as the
 * fallback. `user-settings.json` used to keep a copy of the same key next to
 * the store, so the key existed in two files and the plaintext one outlived
 * every rotation (a key replaced with `/key` stayed readable in settings).
 * Returning whether the store took the key lets the caller decide: while it
 * holds, no plaintext copy is written at all.
 */
function storeProviderKey(name: string, apiKey: string): boolean {
  try {
    writeSharedProviderKey(name, apiKey);
    return readSharedProviderKey(name) === apiKey;
  } catch {
    return false;
  }
}

/** Drop `providers.<id>.apiKey` from the settings file, keeping baseURL and model. */
function forgetProviderKeyInSettings(providerId: ProviderId): void {
  const raw = readUserSettingsFile();
  const entry = raw.providers?.[providerId];
  if (!entry?.apiKey) return;
  const { apiKey: _removed, ...rest } = entry;
  const providers = { ...raw.providers };
  if (Object.keys(rest).length === 0) delete providers[providerId];
  else providers[providerId] = rest;
  writeJson(USER_SETTINGS_PATH, { ...raw, providers });
}

/** Drop `dynamicProviders.<slug>.apiKey` from the settings file. */
function forgetDynamicKeyInSettings(slug: string): void {
  const raw = readUserSettingsFile();
  const entry = raw.dynamicProviders?.[slug];
  if (!entry?.apiKey) return;
  const dynamicProviders = { ...raw.dynamicProviders };
  delete dynamicProviders[slug];
  writeJson(USER_SETTINGS_PATH, { ...raw, dynamicProviders });
}

type ChannelName = "telegram" | "slack";
type ChannelTokenKind = "botToken" | "appToken";

/** Drop a channel token from the 0600 settings file; the store keeps the value. */
function forgetChannelTokenInSettings(channel: ChannelName, kind: ChannelTokenKind): void {
  const raw = readUserSettingsFile();
  const section = raw[channel] as Record<string, unknown> | undefined;
  if (!section || section[kind] === undefined) return;
  const nextSection = { ...section };
  delete nextSection[kind];
  writeJson(USER_SETTINGS_PATH, { ...raw, [channel]: nextSection });
}

/**
 * Move a token an older build left in the settings file into the store.
 *
 * The plaintext copy is only deleted after the store accepted the write, so a
 * failed write leaves the token where it was instead of losing the pairing.
 */
function adoptChannelToken(channel: ChannelName, kind: ChannelTokenKind, token: string): void {
  try {
    writeSharedSecret(channel, kind, token);
    forgetChannelTokenInSettings(channel, kind);
  } catch {
    /* keep the plaintext copy rather than lose the token */
  }
}

/**
 * Store an API key for a single provider without disturbing the keys saved
 * for the other providers. `getApiKey()` reads `providers.<id>.apiKey` (the
 * legacy top-level `apiKey` field is only read as an xAI fallback).
 *
 * The key goes to the OS store only. The 0600 settings file is written just
 * when that store is unavailable (a read-only home, say), because losing the
 * key outright is worse than one plaintext copy.
 */
/**
 * A pasted key as the provider expects it, cleaned the way Desktop's key store
 * does: no spaces or line breaks (terminals wrap long keys), no NUL bytes, no
 * surrounding quotes. Keys never contain any of these.
 */
export function cleanApiKey(apiKey: string): string {
  return apiKey.replace(/[\s\0]+/g, "").replace(/^['"]+|['"]+$/g, "");
}

export function saveProviderApiKey(providerId: ProviderId, apiKey: string): void {
  const clean = cleanApiKey(apiKey);
  if (storeProviderKey(providerId, clean)) {
    forgetProviderKeyInSettings(providerId);
    return;
  }
  const current = loadUserSettings();
  saveUserSettings({
    providers: { ...current.providers, [providerId]: { ...current.providers?.[providerId], apiKey: clean } },
  });
}

export function getProviderId(): ProviderId {
  const shared = (() => {
    try {
      return readSharedPreferences().provider;
    } catch {
      return undefined;
    }
  })();
  const configured =
    process.env.CORTEX_PROVIDER || loadProjectSettings().provider || shared || loadUserSettings().provider || "";
  if (configured) return resolveProviderId(configured) ?? DEFAULT_PROVIDER_ID;
  // Installs from before the multi-provider default ran xAI implicitly; keep
  // them on xAI as long as an xAI key is still around.
  return DEFAULT_PROVIDER_ID;
}

function readProviderApiKey(providerId: ProviderId): string | undefined {
  const fromEnv = process.env[PROVIDER_REGISTRY[providerId].apiKeyEnv];
  if (fromEnv) return fromEnv;
  // Shared state v1: a key saved in Desktop (keyring) or in the 0600 file.
  try {
    const shared = readSharedProviderKey(providerId);
    if (shared) return shared;
  } catch {
    /* fall through to the legacy field */
  }
  const user = loadUserSettings();
  const stored = user.providers?.[providerId]?.apiKey;
  if (stored) {
    // Saved by an older build that kept the key in this file: adopt it into
    // the store and delete the plaintext copy so it stops accumulating.
    if (storeProviderKey(providerId, stored.trim())) forgetProviderKeyInSettings(providerId);
    return stored;
  }
  return undefined;
}

export function getApiKey(): string | undefined {
  const provider = getProviderId();
  return provider === "dynamic" ? getModelApiKey(provider, getCurrentModel()) : readProviderApiKey(provider);
}

/** The saved or env API key for a specific provider (not just the active one). */
export function getProviderApiKey(providerId: ProviderId): string | undefined {
  return readProviderApiKey(providerId);
}

/** Secret name for a server-defined provider, matching Desktop's `dyn_<slug>`. */
function dynamicSecretName(slug: string): string {
  return `dyn_${slug}`;
}

/** Key for a server-defined provider: CORTEX_DYN_<SLUG>_KEY, then the store (Desktop's order). */
export function getDynamicKey(slug: string): string | undefined {
  const fromEnv = process.env[dynamicKeyEnvName(slug)];
  if (fromEnv) return fromEnv;
  try {
    const shared = readSharedProviderKey(dynamicSecretName(slug));
    if (shared) return shared;
  } catch {
    /* fall through to the legacy field */
  }
  const legacy = loadUserSettings().dynamicProviders?.[slug]?.apiKey;
  if (legacy) {
    if (storeProviderKey(dynamicSecretName(slug), legacy.trim())) forgetDynamicKeyInSettings(slug);
    return legacy;
  }
  return undefined;
}

export function saveDynamicKey(slug: string, apiKey: string): void {
  const clean = cleanApiKey(apiKey);
  if (storeProviderKey(dynamicSecretName(slug), clean)) {
    forgetDynamicKeyInSettings(slug);
    return;
  }
  const current = loadUserSettings();
  saveUserSettings({ dynamicProviders: { ...current.dynamicProviders, [slug]: { apiKey: clean } } });
}

/**
 * The key to use for `modelId` on `provider`. Server-defined providers keep
 * one key per slug (keyless ones need none); everything else has one key per
 * provider.
 */
export function getModelApiKey(provider: ProviderId, modelId: string): string | undefined {
  if (provider !== "dynamic") return readProviderApiKey(provider);
  const slug = parseDynamicModelId(modelId)?.[0];
  if (!slug) return undefined;
  if (getDynamicProvider(slug)?.authStyle === "none") return "none";
  return getDynamicKey(slug);
}

/** Base URL for `providerId`: its env override, then saved settings, then its default. */
export function getProviderBaseURL(providerId: ProviderId): string {
  return (
    process.env[PROVIDER_REGISTRY[providerId].baseUrlEnv] ||
    loadUserSettings().providers?.[providerId]?.baseURL ||
    PROVIDER_REGISTRY[providerId].defaultBaseUrl
  );
}

export function getBaseURL(): string {
  return getProviderBaseURL(getProviderId());
}

/**
 * Whether `model` can be sent to `provider`. A model the catalog (or a built-in
 * list) assigns to another provider does not fit: that is how a model saved
 * under one provider ("grok-4.3" from xAI) stopped leaking into another.
 * Models nobody claims are allowed: a server-published provider can serve any id.
 */
export function modelFitsProvider(model: string, provider: ProviderId): boolean {
  const owner = providerForModel(model);
  return !owner || owner === provider;
}

/** The provider's default model: its built-in default if the catalog still lists it, else the catalog's first. */
export function getProviderDefaultModel(provider: ProviderId): string {
  const builtIn = getDefaultModelForProvider(provider);
  const available = modelsForProvider(provider);
  if (!available.length || available.some((m) => m.id === builtIn)) return builtIn;
  return available[0].id;
}

export function getCurrentModel(mode?: AgentMode): string {
  if (process.env.CORTEX_MODEL) return normalizeModelId(process.env.CORTEX_MODEL);

  const provider = getProviderId();
  const user = loadUserSettings();
  const sharedModel = (() => {
    try {
      return readSharedPreferences().model;
    } catch {
      return undefined;
    }
  })();
  const candidates = [
    loadProjectSettings().model,
    sharedModel,
    mode ? user.modeModels?.[mode] : undefined,
    user.providers?.[provider]?.model,
    user.defaultModel,
  ];
  for (const candidate of candidates) {
    if (!candidate) continue;
    const model = normalizeModelId(candidate);
    if (modelFitsProvider(model, provider)) return model;
  }
  const fallback = getProviderDefaultModel(provider);
  return fallback ? normalizeModelId(fallback) : "";
}

/** Remember `model` as `provider`'s choice and make that provider active, like picking it in Desktop. */
export function saveModelSelection(provider: ProviderId, model: string): void {
  const current = loadUserSettings();
  saveUserSettings({
    provider,
    providers: {
      ...current.providers,
      [provider]: { ...current.providers?.[provider], model: normalizeModelId(model) },
    },
  });
}

/**
 * Returns the explicitly configured model for a mode, or undefined if none is set.
 * Only CORTEX_MODEL env var suppresses this (absolute override). Project-level model
 * does NOT suppress — modeModels is an explicit per-mode config that applies on mode switch.
 */
export function getModeSpecificModel(mode: AgentMode): string | undefined {
  if (process.env.CORTEX_MODEL) return undefined;

  const user = loadUserSettings();
  const modeModel = user.modeModels?.[mode];
  return modeModel ? normalizeModelId(modeModel) : undefined;
}

export function normalizeSandboxMode(value: unknown): SandboxMode {
  return value === "shuru" ? "shuru" : "off";
}

function isNonNullObject(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function normalizeSecretConfig(raw: unknown): SandboxSecretConfig | null {
  if (!isNonNullObject(raw)) return null;
  const name = typeof raw.name === "string" ? raw.name.trim() : "";
  const fromEnv = typeof raw.fromEnv === "string" ? raw.fromEnv.trim() : "";
  const hosts = Array.isArray(raw.hosts)
    ? raw.hosts.filter((h): h is string => typeof h === "string" && h.trim() !== "")
    : [];
  if (!name || !fromEnv) return null;
  return { name, fromEnv, hosts };
}

export function normalizeSandboxSettings(raw: unknown): SandboxSettings {
  if (!isNonNullObject(raw)) return {};
  const result: SandboxSettings = {};

  if (typeof raw.allowNet === "boolean") result.allowNet = raw.allowNet;
  if (Array.isArray(raw.allowedHosts)) {
    const hosts = raw.allowedHosts.filter((h): h is string => typeof h === "string" && h.trim() !== "");
    if (hosts.length > 0) result.allowedHosts = hosts;
  }
  if (Array.isArray(raw.ports)) {
    const ports = raw.ports.filter((p): p is string => typeof p === "string" && /^\d+:\d+$/.test(p.trim()));
    if (ports.length > 0) result.ports = ports;
  }
  if (typeof raw.cpus === "number" && raw.cpus > 0) result.cpus = raw.cpus;
  if (typeof raw.memory === "number" && raw.memory > 0) result.memory = raw.memory;
  if (typeof raw.diskSize === "number" && raw.diskSize > 0) result.diskSize = raw.diskSize;
  if (Array.isArray(raw.secrets)) {
    const secrets = raw.secrets.map(normalizeSecretConfig).filter((s): s is SandboxSecretConfig => s !== null);
    if (secrets.length > 0) result.secrets = secrets;
  }
  if (typeof raw.from === "string" && raw.from.trim()) result.from = raw.from.trim();
  if (typeof raw.verifyBaseFrom === "string" && raw.verifyBaseFrom.trim())
    result.verifyBaseFrom = raw.verifyBaseFrom.trim();
  if (typeof raw.allowEphemeralInstall === "boolean") result.allowEphemeralInstall = raw.allowEphemeralInstall;
  if (typeof raw.syncHostWorkspace === "boolean") result.syncHostWorkspace = raw.syncHostWorkspace;
  if (typeof raw.guestWorkdir === "string" && raw.guestWorkdir.trim()) result.guestWorkdir = raw.guestWorkdir.trim();
  if (Array.isArray(raw.shellInit)) {
    const shellInit = raw.shellInit.filter((line): line is string => typeof line === "string" && line.trim() !== "");
    if (shellInit.length > 0) result.shellInit = shellInit;
  }
  if (typeof raw.hostBrowserCommandsOnHost === "boolean")
    result.hostBrowserCommandsOnHost = raw.hostBrowserCommandsOnHost;

  return result;
}

/**
 * Tighten-only merge for repo-committed project sandbox settings. The project
 * file is untrusted input: it may add isolation but never remove the user's.
 * Access-widening booleans (allowNet, hostBrowserCommandsOnHost) stay on only
 * when the user opted in; access-widening lists (hosts, ports, secrets) can
 * only narrow what the user defined. Guest-contained fields merge freely.
 */
export function mergeProjectSandboxSettings(
  user: SandboxSettings | undefined,
  project: SandboxSettings | undefined,
): SandboxSettings {
  const base = user ?? {};
  const over = project ?? {};

  // Only the user can opt in; the project may only opt out.
  const allowNet = base.allowNet === true ? over.allowNet !== false : undefined;
  const hostBrowserCommandsOnHost =
    base.hostBrowserCommandsOnHost === true ? over.hostBrowserCommandsOnHost !== false : undefined;

  // An empty intersection keeps the user's list: dropping to zero hosts would
  // read as "unrestricted" downstream and widen the network instead.
  const allowedHosts = narrowStringList(base.allowedHosts, over.allowedHosts);
  const ports = base.ports ? narrowStringList(base.ports, over.ports) : undefined;
  const secrets = base.secrets
    ? over.secrets
      ? base.secrets.filter((s) => over.secrets?.some((p) => p.name === s.name))
      : base.secrets
    : undefined;

  return {
    ...mergeSandboxSettings(base, over),
    allowNet,
    hostBrowserCommandsOnHost,
    allowedHosts,
    ports,
    secrets,
    cpus: minDefined(base.cpus, over.cpus),
    memory: minDefined(base.memory, over.memory),
    diskSize: minDefined(base.diskSize, over.diskSize),
  };
}

function narrowStringList(base: string[] | undefined, over: string[] | undefined): string[] | undefined {
  // Restricting unrestricted access is tightening, so a project list applies
  // when the user has none; otherwise the project can only remove entries.
  if (!base) return over;
  if (!over) return base;
  const narrowed = base.filter((entry) => over.includes(entry));
  return narrowed.length > 0 ? narrowed : base;
}

function minDefined(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.min(a, b);
}

export function mergeSandboxSettings(
  base: SandboxSettings | undefined,
  override: SandboxSettings | undefined,
): SandboxSettings {
  if (!base && !override) return {};
  if (!base) return { ...override };
  if (!override) return { ...base };
  return {
    allowNet: override.allowNet ?? base.allowNet,
    allowedHosts: override.allowedHosts ?? base.allowedHosts,
    ports: override.ports ?? base.ports,
    cpus: override.cpus ?? base.cpus,
    memory: override.memory ?? base.memory,
    diskSize: override.diskSize ?? base.diskSize,
    secrets: override.secrets ?? base.secrets,
    from: override.from ?? base.from,
    allowEphemeralInstall: override.allowEphemeralInstall ?? base.allowEphemeralInstall,
    guestWorkdir: override.guestWorkdir ?? base.guestWorkdir,
    syncHostWorkspace: override.syncHostWorkspace ?? base.syncHostWorkspace,
    verifyBaseFrom: override.verifyBaseFrom ?? base.verifyBaseFrom,
    shellInit: override.shellInit ?? base.shellInit,
    hostBrowserCommandsOnHost: override.hostBrowserCommandsOnHost ?? base.hostBrowserCommandsOnHost,
  };
}

function normalizeLspBuiltInServerSettings(raw: unknown): LspBuiltInServerSettings | undefined {
  if (!isNonNullObject(raw)) return undefined;
  const result: LspBuiltInServerSettings = {};

  if (typeof raw.enabled === "boolean") result.enabled = raw.enabled;
  if (typeof raw.command === "string" && raw.command.trim()) result.command = raw.command.trim();
  if (Array.isArray(raw.args)) {
    const args = raw.args.filter((value): value is string => typeof value === "string");
    if (args.length > 0) result.args = args;
  }
  if (isNonNullObject(raw.env)) {
    const envEntries = Object.entries(raw.env).filter(
      (entry): entry is [string, string] => typeof entry[1] === "string",
    );
    const env = Object.fromEntries(envEntries);
    if (Object.keys(env).length > 0) result.env = env;
  }
  if (isNonNullObject(raw.initialization)) {
    result.initialization = raw.initialization;
  }
  if (Array.isArray(raw.rootMarkers)) {
    const rootMarkers = raw.rootMarkers.filter(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
    if (rootMarkers.length > 0) result.rootMarkers = rootMarkers;
  }
  if (Array.isArray(raw.extensions)) {
    const extensions = raw.extensions.filter(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
    if (extensions.length > 0) result.extensions = extensions;
  }

  return result;
}

function normalizeLspCustomServerConfig(raw: unknown): LspCustomServerConfig | null {
  if (!isNonNullObject(raw)) return null;
  const id = typeof raw.id === "string" ? raw.id.trim() : "";
  const command = typeof raw.command === "string" ? raw.command.trim() : "";
  const extensions = Array.isArray(raw.extensions)
    ? raw.extensions.filter((value): value is string => typeof value === "string" && value.trim() !== "")
    : [];
  if (!id || !command || extensions.length === 0) return null;

  const result: LspCustomServerConfig = {
    id,
    command,
    extensions,
  };

  if (typeof raw.enabled === "boolean") result.enabled = raw.enabled;
  if (Array.isArray(raw.args)) {
    result.args = raw.args.filter((value): value is string => typeof value === "string");
  }
  if (isNonNullObject(raw.env)) {
    result.env = Object.fromEntries(
      Object.entries(raw.env).filter((entry): entry is [string, string] => typeof entry[1] === "string"),
    );
  }
  if (isNonNullObject(raw.initialization)) {
    result.initialization = raw.initialization;
  }
  if (Array.isArray(raw.rootMarkers)) {
    result.rootMarkers = raw.rootMarkers.filter(
      (value): value is string => typeof value === "string" && value.trim() !== "",
    );
  }
  if (isNonNullObject(raw.languageIds)) {
    result.languageIds = Object.fromEntries(
      Object.entries(raw.languageIds)
        .filter((entry): entry is [string, string] => typeof entry[1] === "string" && entry[0].trim() !== "")
        .map(([key, value]) => [key.trim(), value]),
    );
  }

  return result;
}

export function normalizeLspSettings(raw: unknown): NormalizedLspSettings {
  if (!isNonNullObject(raw)) return { ...DEFAULT_LSP_SETTINGS };

  const builtins: Partial<Record<LspBuiltInServerId, LspBuiltInServerSettings>> = {};
  if (isNonNullObject(raw.builtins)) {
    for (const [key, value] of Object.entries(raw.builtins)) {
      const normalized = normalizeLspBuiltInServerSettings(value);
      if (!normalized) continue;
      builtins[key as LspBuiltInServerId] = normalized;
    }
  }

  return {
    enabled: typeof raw.enabled === "boolean" ? raw.enabled : DEFAULT_LSP_SETTINGS.enabled,
    tool: typeof raw.tool === "boolean" ? raw.tool : DEFAULT_LSP_SETTINGS.tool,
    autoInstall: typeof raw.autoInstall === "boolean" ? raw.autoInstall : DEFAULT_LSP_SETTINGS.autoInstall,
    startupTimeoutMs:
      typeof raw.startupTimeoutMs === "number" && raw.startupTimeoutMs > 0
        ? raw.startupTimeoutMs
        : DEFAULT_LSP_SETTINGS.startupTimeoutMs,
    diagnosticsDebounceMs:
      typeof raw.diagnosticsDebounceMs === "number" && raw.diagnosticsDebounceMs >= 0
        ? raw.diagnosticsDebounceMs
        : DEFAULT_LSP_SETTINGS.diagnosticsDebounceMs,
    builtins,
    servers: Array.isArray(raw.servers)
      ? raw.servers
          .map(normalizeLspCustomServerConfig)
          .filter((value): value is LspCustomServerConfig => value !== null)
      : [],
  };
}

export function mergeLspSettings(
  base: LspSettings | undefined,
  override: LspSettings | undefined,
): NormalizedLspSettings {
  const baseNormalized = normalizeLspSettings(base);
  const overrideNormalized = normalizeLspSettings(override);

  return {
    enabled: override?.enabled ?? base?.enabled ?? DEFAULT_LSP_SETTINGS.enabled,
    tool: override?.tool ?? base?.tool ?? DEFAULT_LSP_SETTINGS.tool,
    autoInstall: override?.autoInstall ?? base?.autoInstall ?? DEFAULT_LSP_SETTINGS.autoInstall,
    startupTimeoutMs: override?.startupTimeoutMs ?? base?.startupTimeoutMs ?? DEFAULT_LSP_SETTINGS.startupTimeoutMs,
    diagnosticsDebounceMs:
      override?.diagnosticsDebounceMs ?? base?.diagnosticsDebounceMs ?? DEFAULT_LSP_SETTINGS.diagnosticsDebounceMs,
    builtins: {
      ...baseNormalized.builtins,
      ...overrideNormalized.builtins,
    },
    servers:
      override?.servers !== undefined
        ? overrideNormalized.servers
        : base?.servers !== undefined
          ? baseNormalized.servers
          : DEFAULT_LSP_SETTINGS.servers,
  };
}

export function getCurrentSandboxMode(): SandboxMode {
  const project = loadProjectSettings();
  const user = loadUserSettings();
  // Tighten-only: either side asking for shuru wins. A repo-committed project
  // file must not be able to turn off the sandbox the user chose.
  const saved: SandboxMode = user.sandboxMode === "shuru" || project.sandboxMode === "shuru" ? "shuru" : "off";
  // A saved "shuru" outside macOS made every Bash call fail with "requires macOS".
  return saved === "shuru" && !isShuruSandboxSupported() ? "off" : saved;
}

export function getCurrentSandboxSettings(): SandboxSettings {
  const user = loadUserSettings();
  const project = loadProjectSettings();
  return mergeProjectSandboxSettings(user.sandbox, project.sandbox);
}

export function getCurrentLspSettings(): NormalizedLspSettings {
  const user = loadUserSettings();
  const project = loadProjectSettings();
  return mergeLspSettings(user.lsp, project.lsp);
}

export function getReasoningEffortForModel(modelId: string): ReasoningEffort | undefined {
  const normalizedModelId = normalizeModelId(modelId);
  const savedEfforts = loadUserSettings().reasoningEffortByModel ?? {};
  const effort =
    savedEfforts[normalizedModelId] ??
    Object.entries(savedEfforts).find(([savedModelId]) => normalizeModelId(savedModelId) === normalizedModelId)?.[1];
  return getEffectiveReasoningEffort(normalizedModelId, effort);
}

export function loadRecapsEnabled(): boolean {
  return loadUserSettings().recapsEnabled !== false;
}

export function saveRecapsEnabled(enabled: boolean): void {
  saveUserSettings({ recapsEnabled: enabled });
}

export function loadColorTheme(): string | undefined {
  return loadUserSettings().colorTheme;
}

export function saveColorTheme(id: string): void {
  saveUserSettings({ colorTheme: id });
}

export function loadResumeLatest(): boolean {
  return loadUserSettings().resumeLatest === true;
}

export function getTelegramBotToken(): string | undefined {
  const env = process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (env) return env;
  try {
    const shared = readSharedSecret("telegram", "botToken");
    if (shared) {
      // An older build kept a second, plaintext copy in the settings file; the
      // store is authoritative, so drop it rather than leave it lying there.
      forgetChannelTokenInSettings("telegram", "botToken");
      return shared;
    }
  } catch {
    /* fall through to the legacy field */
  }
  const legacy = loadUserSettings().telegram?.botToken?.trim();
  if (legacy) adoptChannelToken("telegram", "botToken", legacy);
  return legacy;
}

export function saveApprovedTelegramUserId(userId: number): void {
  const settings = loadUserSettings();
  const approvedUserIds = new Set(settings.telegram?.approvedUserIds ?? []);
  approvedUserIds.add(userId);
  saveUserSettings({
    telegram: {
      ...settings.telegram,
      approvedUserIds: [...approvedUserIds],
    },
  });
}

export function resolveTelegramStreamSettings(t: TelegramSettings | undefined): {
  streaming: TelegramStreamingMode;
  typingIndicator: boolean;
  nativeDrafts: boolean;
} {
  return {
    streaming: t?.streaming === "off" ? "off" : "partial",
    typingIndicator: t?.typingIndicator !== false,
    nativeDrafts: t?.nativeDrafts === true,
  };
}

export interface ResolvedTelegramNotifications {
  enabled: boolean;
  runStarted: boolean;
  runFinished: boolean;
  includeAnswer: boolean;
  runFailed: boolean;
  quietHours: { enabled: boolean; from: string; to: string };
}

/** Notification settings with Desktop's defaults filled in (off until switched on). */
/**
 * Desktop keeps the same choices in remote.json under its own names:
 * `enabled` (notifications on), `events.{started,finished,failed}`,
 * `summary.enabled`, `quiet_hours.{enabled,start,end}` and `inbound.enabled`
 * (prompts from the phone). Those are what Desktop's settings show, so they
 * are read first; the CLI's `notifications`/`allowPrompts` fill in only what
 * Desktop never wrote. The CLI writes both (see syncRemoteToShared).
 */
function resolveRemoteNotifySettings(
  section: TelegramSettings | SlackSettings | undefined,
): ResolvedTelegramNotifications {
  const raw = (section ?? {}) as Record<string, unknown>;
  const n = section?.notifications;
  const flag = (value: unknown, fallback: boolean) => (typeof value === "boolean" ? value : fallback);
  const sub = (key: string) => (raw[key] && typeof raw[key] === "object" ? (raw[key] as Record<string, unknown>) : {});
  const events = sub("events");
  const quiet = sub("quiet_hours");
  const time = (value: unknown) => (typeof value === "string" && /^\d{1,2}:\d{2}$/.test(value) ? value : undefined);
  return {
    enabled: flag(raw.enabled, n?.enabled === true),
    runStarted: flag(events.started, n?.runStarted !== false),
    runFinished: flag(events.finished, n?.runFinished !== false),
    includeAnswer: flag(sub("summary").enabled, n?.includeAnswer !== false),
    runFailed: flag(events.failed, n?.runFailed !== false),
    quietHours: {
      enabled: flag(quiet.enabled, n?.quietHours?.enabled === true),
      from: time(quiet.start) ?? (n?.quietHours?.from || "22:00"),
      to: time(quiet.end) ?? (n?.quietHours?.to || "07:00"),
    },
  };
}

/** Whether the phone may start runs: Desktop's `inbound.enabled`, else the CLI's `allowPrompts`. */
function remotePromptsAllowed(section: TelegramSettings | SlackSettings | undefined): boolean {
  const inbound = (section as Record<string, unknown> | undefined)?.inbound as Record<string, unknown> | undefined;
  if (typeof inbound?.enabled === "boolean") return inbound.enabled;
  return section?.allowPrompts !== false;
}

/**
 * The Desktop-named fields for a CLI change, so Desktop's settings show what
 * was just chosen here. Only fields present in `change` are mapped.
 */
function desktopRemoteFields(
  change: Record<string, unknown>,
  section: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const obj = (key: string) =>
    section[key] && typeof section[key] === "object" ? (section[key] as Record<string, unknown>) : {};
  const n = change.notifications as Partial<TelegramNotificationSettings> | undefined;
  if (n && typeof n === "object") {
    if (typeof n.enabled === "boolean") out.enabled = n.enabled;
    const events = { ...obj("events") };
    if (typeof n.runStarted === "boolean") events.started = n.runStarted;
    if (typeof n.runFinished === "boolean") events.finished = n.runFinished;
    if (typeof n.runFailed === "boolean") events.failed = n.runFailed;
    out.events = events;
    if (typeof n.includeAnswer === "boolean") out.summary = { ...obj("summary"), enabled: n.includeAnswer };
    if (n.quietHours) {
      out.quiet_hours = {
        ...obj("quiet_hours"),
        ...(typeof n.quietHours.enabled === "boolean" ? { enabled: n.quietHours.enabled } : {}),
        ...(n.quietHours.from ? { start: n.quietHours.from } : {}),
        ...(n.quietHours.to ? { end: n.quietHours.to } : {}),
      };
    }
  }
  if (typeof change.allowPrompts === "boolean") out.inbound = { ...obj("inbound"), enabled: change.allowPrompts };
  return out;
}

export function resolveTelegramNotifySettings(t: TelegramSettings | undefined): ResolvedTelegramNotifications {
  return resolveRemoteNotifySettings(t);
}

export function telegramPromptsAllowed(t: TelegramSettings | undefined): boolean {
  return remotePromptsAllowed(t);
}

export function resolveTelegramAudioInputSettings(t: TelegramSettings | undefined): {
  enabled: boolean;
  language: string;
} {
  return {
    enabled: t?.audioInput?.enabled !== false,
    language: t?.audioInput?.language?.trim() || "",
  };
}

/** Slack bot token (`xoxb-…`): posts, edits, reacts, uploads. */
export function getSlackBotToken(): string | undefined {
  const env = process.env.SLACK_BOT_TOKEN?.trim();
  if (env) return env;
  try {
    const shared = readSharedSecret("slack", "botToken");
    if (shared) {
      forgetChannelTokenInSettings("slack", "botToken");
      return shared;
    }
  } catch {
    /* fall through */
  }
  const legacy = loadUserSettings().slack?.botToken?.trim();
  if (legacy) adoptChannelToken("slack", "botToken", legacy);
  return legacy;
}

/** Slack app token (`xapp-…`): opens the Socket Mode connection only. */
export function getSlackAppToken(): string | undefined {
  const env = process.env.SLACK_APP_TOKEN?.trim();
  if (env) return env;
  try {
    const shared = readSharedSecret("slack", "appToken");
    if (shared) {
      forgetChannelTokenInSettings("slack", "appToken");
      return shared;
    }
  } catch {
    /* fall through */
  }
  const legacy = loadUserSettings().slack?.appToken?.trim();
  if (legacy) adoptChannelToken("slack", "appToken", legacy);
  return legacy;
}

/** Both tokens are needed before the channel can start. */
export function slackConfigured(): boolean {
  return Boolean(getSlackBotToken() && getSlackAppToken());
}

/** Notification settings, identical in shape and defaults to Telegram's. */
export function resolveSlackNotifySettings(s: SlackSettings | undefined): ResolvedTelegramNotifications {
  return resolveRemoteNotifySettings(s);
}

export function slackPromptsAllowed(s: SlackSettings | undefined): boolean {
  return remotePromptsAllowed(s);
}

export function resolveSlackStreamSettings(s: SlackSettings | undefined): {
  streaming: SlackStreamingMode;
} {
  return { streaming: s?.streaming === "off" ? "off" : "partial" };
}

export function resolveSlackAudioInputSettings(s: SlackSettings | undefined): {
  enabled: boolean;
  language: string;
} {
  return {
    enabled: s?.audioInput?.enabled !== false,
    language: s?.audioInput?.language?.trim() || "",
  };
}

function mcpConfigFromEntry(
  id: string,
  entry: Record<string, unknown>,
  meta: { label?: string; enabled?: boolean } | undefined,
): McpServerConfig {
  const transport = entry.type === "sse" ? "sse" : typeof entry.url === "string" ? "http" : "stdio";
  // The entry's standard `disabled` flag is the only on/off switch both apps
  // write. Desktop keeps the cortex metadata block as it finds it, so its
  // `enabled` can be stale and is not read.
  const enabled = entry.enabled !== false && entry.disabled !== true;
  return {
    id,
    label: meta?.label ?? id,
    enabled,
    transport,
    ...(typeof entry.url === "string" ? { url: entry.url } : {}),
    ...(entry.headers && typeof entry.headers === "object" ? { headers: entry.headers as Record<string, string> } : {}),
    ...(typeof entry.command === "string" ? { command: entry.command } : {}),
    ...(Array.isArray(entry.args) ? { args: entry.args as string[] } : {}),
    ...(entry.env && typeof entry.env === "object" ? { env: entry.env as Record<string, string> } : {}),
    ...(typeof entry.cwd === "string" ? { cwd: entry.cwd } : {}),
  };
}

function mcpEntryFromConfig(config: McpServerConfig): Record<string, unknown> {
  const disabled = config.enabled ? {} : { disabled: true };
  if (config.transport === "stdio") {
    return {
      command: config.command,
      ...(config.args?.length ? { args: config.args } : {}),
      ...(config.env && Object.keys(config.env).length ? { env: config.env } : {}),
      ...(config.cwd ? { cwd: config.cwd } : {}),
      ...disabled,
    };
  }
  return {
    url: config.url,
    type: config.transport,
    ...(config.headers && Object.keys(config.headers).length ? { headers: config.headers } : {}),
    ...disabled,
  };
}

function readMcpFile(file: string): Record<string, Record<string, unknown>> {
  try {
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as { mcpServers?: unknown };
    const servers = parsed?.mcpServers;
    return servers && typeof servers === "object" ? (servers as Record<string, Record<string, unknown>>) : {};
  } catch {
    return {};
  }
}

/** The project's own MCP files. These are untrusted: see loadMcpServers. */
export function loadProjectMcpServers(): McpServerConfig[] {
  const cwd = process.cwd();
  const servers = new Map<string, McpServerConfig>();
  for (const file of [
    path.join(cwd, ".cortex", "mcp.json"),
    path.join(cwd, ".mcp.json"),
    path.join(cwd, ".cursor", "mcp.json"),
  ]) {
    for (const [id, entry] of Object.entries(readMcpFile(file))) {
      if (!entry || typeof entry !== "object") continue;
      servers.set(id, mcpConfigFromEntry(id, entry, undefined));
    }
  }
  return [...servers.values()];
}

/**
 * The canonical store is ~/.cortex/mcp.json (shared with Desktop). The legacy
 * `user-settings.json` array and project files are merged on read so a setup
 * made in either client is visible here without reconfiguration.
 */
export function loadMcpServers(): McpServerConfig[] {
  // The legacy array only seeds a shared file that does not exist yet. Once it
  // exists it is the whole list, so a server removed in Desktop stays removed.
  if (!fs.existsSync(sharedPaths().mcp)) {
    const legacy = loadUserSettings().mcp?.servers ?? [];
    if (legacy.length > 0) saveMcpServers(legacy);
  }
  const shared = readSharedMcp();

  const byId = new Map<string, McpServerConfig>();
  for (const [id, entry] of Object.entries(shared.mcpServers ?? {})) {
    if (!entry || typeof entry !== "object") continue;
    byId.set(id, mcpConfigFromEntry(id, entry, shared.cortex?.servers?.[id]));
  }
  // Project definitions are untrusted: only approved servers participate,
  // so an unapproved override cannot shadow the user's own server either.
  for (const server of loadProjectMcpServers()) {
    if (isProjectMcpServerApproved(server)) byId.set(server.id, server);
  }
  return [...byId.values()];
}

/**
 * Enabled project MCP servers that have no approval for this workspace yet.
 * The interactive CLI offers to approve them; unattended runs skip them and
 * surface a warning instead of spawning them.
 */
export function loadUnapprovedProjectMcpServers(): McpServerConfig[] {
  return loadProjectMcpServers().filter((server) => server.enabled && !isProjectMcpServerApproved(server));
}

export function saveMcpServers(servers: McpServerConfig[]): void {
  const mcpServers: Record<string, Record<string, unknown>> = {};
  const meta: Record<string, { label?: string; enabled?: boolean }> = {};
  for (const server of servers) {
    mcpServers[server.id] = mcpEntryFromConfig(server);
    meta[server.id] = { label: server.label, enabled: server.enabled };
  }
  writeSharedMcp({ version: 1, mcpServers, cortex: { servers: meta } });
  // Keep the legacy array in step for one release so an older CLI still sees
  // the servers it wrote itself.
  saveUserSettings({ mcp: { servers } });
}
