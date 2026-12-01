/**
 * Server-published model catalog, ported from Cortex Desktop's
 * src/ai/remote_models.py.
 *
 * The Cortex server (`/api/v1/models/config/`, public, no sign-in) is the
 * source of the model list, exactly as for Desktop: adding a model is an admin
 * row, not a CLI release. The catalog is cached to disk so offline starts
 * still list models; until it has ever been fetched, Desktop's own cache is
 * used, and failing that each provider's built-in list. Rows are validated one
 * by one so a malformed row cannot break the list. Each group names the
 * provider that serves its models, which is how a picked model is routed.
 */

import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { getModelInfo, MODELS } from "../llm/models";
import type { ModelInfo } from "../types/index";
import { type DynamicModel, getDynamicModel, getDynamicProviders, parseDynamicModelId } from "./dynamic";
import { getProviderModels, PROVIDER_REGISTRY, type ProviderId } from "./registry";

export const DEFAULT_SERVER_URL = "https://cortex-ide.app";
const CONFIG_PATH = "/api/v1/models/config/";
/** Refetch at most this often (Desktop: _MIN_REFETCH_SECONDS). */
const MIN_REFETCH_MS = 300_000;
const FETCH_TIMEOUT_MS = 5_000;

/**
 * Desktop provider slug → CLI provider. Desktop's "auto" router and its
 * non-chat services (mistral OCR, siliconflow embeddings) have no CLI provider
 * and are left out.
 */
const DESKTOP_PROVIDERS: Record<string, ProviderId> = {
  openrouter: "openrouter",
  anthropic: "anthropic",
  openai: "openai",
  google: "google",
  deepseek: "deepseek",
  alibaba: "qwen",
  mimo: "mimo",
};

export interface CatalogModel {
  id: string;
  name: string;
  description: string;
  provider: ProviderId;
  group: string;
  contextWindow?: number;
  maxOutputTokens?: number;
  priceIn?: number;
  priceOut?: number;
  vision: boolean;
  thinking: boolean;
  deprecated?: { date: string; replacement: string };
}

export interface CatalogGroup {
  label: string;
  provider: ProviderId;
  models: CatalogModel[];
}

/** One row of the server's provider directory (a provider the user brings a key for). */
export interface CatalogProvider {
  provider: ProviderId;
  slug: string;
  name: string;
  description: string;
  keyHint: string;
  signupUrl: string;
  sortOrder: number;
}

export interface ParsedCatalog {
  version: string;
  groups: CatalogGroup[];
  /** BYOK providers in the server's order, like Desktop's Provider API Keys list. */
  directory: CatalogProvider[];
  /** model id (and alias) → model */
  byId: Map<string, CatalogModel>;
}

export type CatalogSource = "server" | "cache" | "desktop-cache" | "";

interface CatalogState {
  catalog: ParsedCatalog | null;
  source: CatalogSource;
  fetchedAt: number;
}

const state: CatalogState = { catalog: null, source: "", fetchedAt: 0 };
let loadedFromDisk = false;
const listeners = new Set<() => void>();

function num(v: unknown): number | undefined {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

/** Validate the server payload. Returns null when unusable, so callers keep what they have. */
export function parseModelConfig(data: unknown): ParsedCatalog | null {
  if (!data || typeof data !== "object") return null;
  const raw = data as { groups?: unknown; version?: unknown; providers?: unknown };
  if (!Array.isArray(raw.groups) || raw.groups.length === 0) return null;

  const groups: CatalogGroup[] = [];
  const byId = new Map<string, CatalogModel>();
  for (const g of raw.groups) {
    if (!g || typeof g !== "object") continue;
    const group = g as Record<string, unknown>;
    const provider =
      DESKTOP_PROVIDERS[
        String(group.provider ?? "")
          .trim()
          .toLowerCase()
      ];
    if (!provider || !Array.isArray(group.models)) continue;
    const label = String(group.label ?? "").trim() || PROVIDER_REGISTRY[provider].label;
    const models: CatalogModel[] = [];
    for (const m of group.models) {
      if (!m || typeof m !== "object") continue;
      const row = m as Record<string, unknown>;
      const id = String(row.id ?? "").trim();
      const name = String(row.name ?? "").trim();
      if (!id || !name || byId.has(id)) continue;
      const model: CatalogModel = {
        id,
        name,
        description: String(row.description ?? "").trim(),
        provider,
        group: label,
        contextWindow: num(row.context_window),
        maxOutputTokens: num(row.max_output_tokens),
        priceIn: num(row.price_in),
        priceOut: num(row.price_out),
        vision: Boolean(row.supports_vision),
        thinking: Boolean(row.supports_thinking),
        ...(row.is_deprecated
          ? {
              deprecated: {
                date: String(row.deprecation_date ?? "").trim(),
                replacement: String(row.replacement_model_id ?? "").trim(),
              },
            }
          : {}),
      };
      models.push(model);
      byId.set(id, model);
      const aliases = Array.isArray(row.aliases) ? row.aliases : String(row.aliases ?? "").split(",");
      for (const alias of aliases) {
        const a = String(alias).trim();
        // Same shape rule as Desktop: lowercase, no spaces, first row wins.
        if (a && a === a.toLowerCase() && !a.includes(" ") && !byId.has(a)) byId.set(a, model);
      }
    }
    if (models.length) groups.push({ label, provider, models });
  }
  if (!groups.length) return null;
  return { version: String(raw.version ?? ""), groups, byId, directory: parseDirectory(raw.providers) };
}

/**
 * The payload's `providers` list as Desktop's key panel reads it: rows the
 * server marks `togglable: false` ("auto" routing, subscription services) and
 * non-BYOK rows have no key to paste, and slugs without a CLI provider are
 * left out.
 */
function parseDirectory(rows: unknown): CatalogProvider[] {
  if (!Array.isArray(rows)) return [];
  const out: CatalogProvider[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const row = r as Record<string, unknown>;
    const slug = String(row.slug ?? "")
      .trim()
      .toLowerCase();
    const provider = DESKTOP_PROVIDERS[slug];
    if (!provider || row.togglable === false || String(row.kind ?? "byok") !== "byok") continue;
    if (out.some((p) => p.provider === provider)) continue;
    out.push({
      provider,
      slug,
      name: String(row.name ?? "").trim() || PROVIDER_REGISTRY[provider].label,
      description: String(row.description ?? "").trim(),
      keyHint: String(row.key_prefix_hint ?? "").trim(),
      signupUrl: String(row.signup_url ?? "").trim(),
      sortOrder: Number.isFinite(Number(row.sort_order)) ? Number(row.sort_order) : out.length,
    });
  }
  return out.sort((a, b) => a.sortOrder - b.sortOrder);
}

// ── Disk cache ──────────────────────────────────────────────────────────────

function cachePath(home = os.homedir()): string {
  return path.join(home, ".cortex", "cli", "model_config_cache.json");
}

/** Desktop's cache, read (never written) so a fresh CLI install already knows the catalog. */
function desktopCachePath(home = os.homedir()): string {
  return path.join(home, ".cortex", "model_config_cache.json");
}

function readCache(file: string): { catalog: ParsedCatalog; mtime: number } | null {
  try {
    const catalog = parseModelConfig(JSON.parse(fs.readFileSync(file, "utf8")));
    return catalog ? { catalog, mtime: fs.statSync(file).mtimeMs } : null;
  } catch {
    return null;
  }
}

function writeCache(data: unknown): void {
  try {
    const file = cachePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data));
    fs.renameSync(tmp, file);
  } catch {
    // A cache we cannot write only costs a refetch next launch.
  }
}

function ensureLoaded(): void {
  if (loadedFromDisk) return;
  loadedFromDisk = true;
  const own = readCache(cachePath());
  if (own) {
    // Age from the file, so a cached launch still refetches once it is stale.
    Object.assign(state, { catalog: own.catalog, source: "cache", fetchedAt: own.mtime });
    return;
  }
  const desktop = readCache(desktopCachePath());
  if (desktop) Object.assign(state, { catalog: desktop.catalog, source: "desktop-cache", fetchedAt: 0 });
}

// ── Server fetch ────────────────────────────────────────────────────────────

export function getServerUrl(): string {
  return (process.env.CORTEX_SERVER_URL || DEFAULT_SERVER_URL).replace(/\/+$/, "");
}

/**
 * Fetch the catalog (ETag-aware) unless it was fetched recently. Never throws;
 * resolves true when the catalog changed. Listeners hear about changes.
 */
export async function refreshCatalog(options: { force?: boolean; clientVersion?: string } = {}): Promise<boolean> {
  ensureLoaded();
  const ownData = state.source === "server" || state.source === "cache";
  if (!options.force && ownData && Date.now() - state.fetchedAt < MIN_REFETCH_MS) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Cortex-Client": "cli",
      "X-Cortex-Platform": process.platform === "darwin" ? "macos" : process.platform === "win32" ? "windows" : "linux",
      "User-Agent": `cortex-cli/${options.clientVersion ?? "dev"}`,
    };
    // Omitting ide_version returns every active row; the CLI's own version is
    // not on the IDE's version scale, so sending it would hide most models.
    if (state.catalog?.version && state.source !== "desktop-cache")
      headers["If-None-Match"] = `"${state.catalog.version}"`;
    const res = await fetch(`${getServerUrl()}${CONFIG_PATH}`, { headers, signal: controller.signal });
    clearTimeout(timer);
    if (res.status === 304) {
      state.fetchedAt = Date.now();
      state.source = "server";
      return false;
    }
    if (!res.ok) return false;
    const data = await res.json();
    const catalog = parseModelConfig(data);
    if (!catalog) return false;
    const changed = catalog.version !== state.catalog?.version;
    Object.assign(state, { catalog, source: "server", fetchedAt: Date.now() });
    writeCache(data);
    if (changed) for (const notify of listeners) notify();
    return changed;
  } catch {
    // Offline or slow: the cached catalog (or built-in lists) stay in place.
    return false;
  }
}

export function onCatalogChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// ── Queries ─────────────────────────────────────────────────────────────────

export function getCatalog(): ParsedCatalog | null {
  ensureLoaded();
  return state.catalog;
}

export function getProviderDirectory(): CatalogProvider[] {
  return getCatalog()?.directory ?? [];
}

export function getCatalogSource(): CatalogSource {
  ensureLoaded();
  return state.source;
}

export function getCatalogModel(modelId: string): CatalogModel | undefined {
  return getCatalog()?.byId.get(modelId.trim());
}

/**
 * Which provider serves `modelId`: the catalog's routing first (like Desktop),
 * then xAI's own model list, then each provider's built-in list. Undefined for
 * ids nobody claims (a custom endpoint's model, say).
 */
export function providerForModel(modelId: string): ProviderId | undefined {
  const id = modelId.trim();
  if (!id) return undefined;
  if (parseDynamicModelId(id)) return "dynamic";
  const fromCatalog = getCatalogModel(id)?.provider;
  if (fromCatalog) return fromCatalog;
  if (MODELS.some((m) => m.id === id || m.aliases?.includes(id))) return "xai";
  for (const provider of Object.keys(PROVIDER_REGISTRY) as ProviderId[]) {
    if (getProviderModels(provider).some((m) => m.id === id)) return provider;
  }
  return undefined;
}

export interface ModelGroup {
  label: string;
  provider: ProviderId;
  models: ModelInfo[];
}

function dynamicInfo(m: DynamicModel): ModelInfo {
  return {
    id: m.id,
    name: m.name,
    contextWindow: m.contextWindow,
    inputPrice: m.priceIn,
    outputPrice: m.priceOut,
    reasoning: m.thinking,
    description: m.description,
    supportsVision: m.vision,
  };
}

function toModelInfo(m: CatalogModel): ModelInfo {
  return {
    id: m.id,
    name: m.deprecated ? `${m.name} (deprecated)` : m.name,
    contextWindow: m.contextWindow ?? 128_000,
    inputPrice: m.priceIn ?? 0,
    outputPrice: m.priceOut ?? 0,
    reasoning: m.thinking,
    description: m.description,
    supportsVision: m.vision,
  };
}

/**
 * Model groups for the picker, Desktop's order: the server catalog's groups,
 * then providers it does not cover (xAI direct, and any provider missing from
 * the catalog) from their built-in lists.
 */
export function getModelGroups(): ModelGroup[] {
  const catalog = getCatalog();
  const groups: ModelGroup[] = (catalog?.groups ?? []).map((g) => ({
    label: g.label,
    provider: g.provider,
    models: g.models.map(toModelInfo),
  }));
  // Server-defined providers come right after the catalog, as in Desktop's dropdown.
  for (const spec of getDynamicProviders()) {
    if (spec.models.length) {
      groups.push({
        label: `${spec.name} (Cortex provider)`,
        provider: "dynamic",
        models: spec.models.map(dynamicInfo),
      });
    }
  }
  const covered = new Set(groups.map((g) => g.provider));
  for (const provider of Object.keys(PROVIDER_REGISTRY) as ProviderId[]) {
    if (covered.has(provider) || provider === "custom") continue;
    const models = getProviderModels(provider);
    if (models.length) groups.push({ label: PROVIDER_REGISTRY[provider].label, provider, models });
  }
  return groups;
}

/** The models a provider serves: catalog rows when the catalog lists any, else the built-in list. */
export function modelsForProvider(provider: ProviderId): ModelInfo[] {
  const fromCatalog = getModelGroups()
    .filter((g) => g.provider === provider)
    .flatMap((g) => g.models);
  return fromCatalog.length ? fromCatalog : getProviderModels(provider);
}

/**
 * Whether a model accepts images, from the catalog or server-provider data.
 * Undefined when nothing says either way (custom endpoints, xAI's own list).
 */
export function modelSupportsVision(modelId: string): boolean | undefined {
  const fromCatalog = getCatalogModel(modelId);
  if (fromCatalog) return fromCatalog.vision;
  const dyn = getDynamicModel(modelId);
  if (dyn) return dyn.vision;
  return undefined;
}

/** Model metadata from xAI's list or the catalog (context window, pricing, reasoning). */
export function getAnyModelInfo(modelId: string): ModelInfo | undefined {
  const xai = getModelInfo(modelId);
  if (xai) return xai;
  const m = getCatalogModel(modelId);
  if (m) return toModelInfo(m);
  const dyn = getDynamicModel(modelId);
  if (dyn) return dynamicInfo(dyn);
  for (const provider of Object.keys(PROVIDER_REGISTRY) as ProviderId[]) {
    const hit = getProviderModels(provider).find((x) => x.id === modelId);
    if (hit) return hit;
  }
  return undefined;
}

/** Test hook: forget loaded state so the next query re-reads disk. */
export function resetCatalogForTests(): void {
  Object.assign(state, { catalog: null, source: "", fetchedAt: 0 });
  loadedFromDisk = false;
  listeners.clear();
}
