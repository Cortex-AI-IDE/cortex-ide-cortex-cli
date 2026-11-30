/**
 * Server-defined providers, ported from Cortex Desktop's
 * src/ai/dynamic_providers.py and src/ai/providers/dynamic_provider.py.
 *
 * Almost every provider speaks the OpenAI chat-completions format, so what
 * differs is data: base URL, auth style, model ids and limits. The Cortex
 * server publishes it (`/api/v1/providers/sync/`; global providers need no
 * sign-in), this caches it, and one generic OpenAI-compatible driver turns an
 * entry into a live model. Model ids are `dp/<slug>/<upstream id>`; the prefix
 * is stripped before the API call. Keys never leave this machine.
 */

import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import * as fs from "fs";
import * as os from "os";
import * as path from "path";

export const DYNAMIC_PREFIX = "dp/";
const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,38}[a-z0-9]$/;
const SYNC_PATH = "/api/v1/providers/sync/";
const MIN_REFETCH_MS = 120_000;
const FETCH_TIMEOUT_MS = 5_000;
/** Body keys a spec may never override (Desktop's _FORBIDDEN_BODY_KEYS). */
const FORBIDDEN_BODY_KEYS = new Set(["model", "messages", "stream", "tools", "tool_choice"]);
/** Headers a spec may never set. */
const FORBIDDEN_HEADERS = new Set(["authorization", "content-type", "host", "cookie"]);
/** Keyless servers ignore it; the SDK wants something. */
const KEYLESS_PLACEHOLDER = "cortex-no-key-required";

export interface DynamicModel {
  /** `dp/<slug>/<upstream>` */
  id: string;
  slug: string;
  upstream: string;
  name: string;
  description: string;
  contextWindow: number;
  maxOutputTokens: number;
  vision: boolean;
  tools: boolean;
  thinking: boolean;
  extraBody: Record<string, unknown>;
  priceIn: number;
  priceOut: number;
}

export interface DynamicProviderSpec {
  slug: string;
  name: string;
  description: string;
  scope: string;
  baseUrl: string;
  authStyle: "bearer" | "header" | "none";
  authHeaderName: string;
  extraHeaders: Record<string, string>;
  extraBody: Record<string, unknown>;
  keyPrefixHint: string;
  signupUrl: string;
  models: DynamicModel[];
}

function int(v: unknown, fallback: number): number {
  const n = Math.trunc(Number(v));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function cleanBody(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  return Object.fromEntries(Object.entries(raw).filter(([k]) => !FORBIDDEN_BODY_KEYS.has(k)));
}

function cleanModel(slug: string, raw: unknown): DynamicModel | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const upstream = String(r.model_id ?? "").trim();
  if (!upstream || upstream.includes(" ")) return null;
  return {
    id: `${DYNAMIC_PREFIX}${slug}/${upstream}`,
    slug,
    upstream,
    name: String(r.name ?? upstream.split("/").pop()).slice(0, 80),
    description: String(r.description ?? "").slice(0, 160),
    contextWindow: int(r.context_window, 128_000),
    maxOutputTokens: int(r.max_output_tokens, 8_192),
    vision: Boolean(r.supports_vision),
    tools: r.supports_tools === undefined ? true : Boolean(r.supports_tools),
    thinking: Boolean(r.supports_thinking),
    extraBody: cleanBody(r.extra_body),
    priceIn: Number(r.price_in) || 0,
    priceOut: Number(r.price_out) || 0,
  };
}

export function cleanProviderSpec(raw: unknown): DynamicProviderSpec | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const slug = String(r.slug ?? "").toLowerCase();
  const baseUrl = String(r.base_url ?? "").replace(/\/+$/, "");
  if (!SLUG_RE.test(slug) || !/^https?:\/\//.test(baseUrl)) return null;
  // A wire format this build cannot drive.
  if ((r.api_style ?? "openai_chat") !== "openai_chat") return null;
  const authStyle = String(r.auth_style || "bearer");
  if (authStyle !== "bearer" && authStyle !== "header" && authStyle !== "none") return null;
  const headers =
    r.extra_headers && typeof r.extra_headers === "object" && !Array.isArray(r.extra_headers)
      ? Object.fromEntries(
          Object.entries(r.extra_headers as Record<string, unknown>)
            .filter(([k]) => !FORBIDDEN_HEADERS.has(k.toLowerCase()))
            .map(([k, v]) => [k, String(v)]),
        )
      : {};
  const spec: DynamicProviderSpec = {
    slug,
    name: String(r.name || slug).slice(0, 64),
    description: String(r.description ?? ""),
    scope: String(r.scope || "global"),
    baseUrl,
    authStyle,
    authHeaderName: String(r.auth_header_name ?? ""),
    extraHeaders: headers,
    extraBody: cleanBody(r.extra_body),
    keyPrefixHint: String(r.key_prefix_hint ?? ""),
    signupUrl: String(r.signup_url ?? ""),
    models: [],
  };
  if (spec.authStyle === "header" && !spec.authHeaderName) return null;
  spec.models = (Array.isArray(r.models) ? r.models : [])
    .map((m) => cleanModel(slug, m))
    .filter((m): m is DynamicModel => m !== null);
  return spec;
}

/** `dp/<slug>/<upstream>` → [slug, upstream], or null when it is not a dynamic id. */
export function parseDynamicModelId(modelId: string): [string, string] | null {
  if (!modelId.toLowerCase().startsWith(DYNAMIC_PREFIX)) return null;
  const rest = modelId.slice(DYNAMIC_PREFIX.length);
  const cut = rest.indexOf("/");
  if (cut <= 0 || cut === rest.length - 1) return null;
  const slug = rest.slice(0, cut).toLowerCase();
  return SLUG_RE.test(slug) ? [slug, rest.slice(cut + 1)] : null;
}

export function dynamicKeyEnvName(slug: string): string {
  return `CORTEX_DYN_${slug.toUpperCase().replace(/-/g, "_")}_KEY`;
}

// ── State and cache ─────────────────────────────────────────────────────────

const state = {
  version: "",
  providers: new Map<string, DynamicProviderSpec>(),
  fetchedAt: 0,
  fromServer: false,
  loaded: false,
};
const listeners = new Set<() => void>();

function cachePath(): string {
  return path.join(os.homedir(), ".cortex", "cli", "dynamic_providers_cache.json");
}

/** Desktop's cache, read (never written) so a fresh install already knows the providers. */
function desktopCachePath(): string {
  return path.join(os.homedir(), ".cortex", "dynamic_providers_cache.json");
}

function apply(payload: unknown): boolean {
  if (!payload || typeof payload !== "object") return false;
  const raw = payload as { providers?: unknown; version?: unknown };
  const providers = new Map<string, DynamicProviderSpec>();
  for (const p of Array.isArray(raw.providers) ? raw.providers : []) {
    const spec = cleanProviderSpec(p);
    if (spec && !providers.has(spec.slug)) providers.set(spec.slug, spec);
  }
  state.providers = providers;
  state.version = String(raw.version ?? "");
  return true;
}

function ensureLoaded(): void {
  if (state.loaded) return;
  state.loaded = true;
  for (const file of [cachePath(), desktopCachePath()]) {
    try {
      if (apply(JSON.parse(fs.readFileSync(file, "utf8")))) {
        state.fetchedAt = file === cachePath() ? fs.statSync(file).mtimeMs : 0;
        return;
      }
    } catch {
      // Missing or unreadable cache: try the next one.
    }
  }
}

/**
 * Sync the provider list (ETag-aware). Never throws; resolves true when it
 * changed. Global providers need no sign-in; a token would add private ones.
 */
export async function refreshDynamicProviders(
  serverUrl: string,
  options: { force?: boolean; token?: string; clientVersion?: string } = {},
): Promise<boolean> {
  ensureLoaded();
  if (!options.force && state.fromServer && Date.now() - state.fetchedAt < MIN_REFETCH_MS) return false;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);
    const headers: Record<string, string> = {
      Accept: "application/json",
      "X-Cortex-Client": "cli",
      "User-Agent": `cortex-cli/${options.clientVersion ?? "dev"}`,
    };
    if (state.version && state.fromServer) headers["If-None-Match"] = `"${state.version}"`;
    if (options.token) headers.Authorization = `Bearer ${options.token}`;
    const res = await fetch(`${serverUrl.replace(/\/+$/, "")}${SYNC_PATH}`, { headers, signal: controller.signal });
    clearTimeout(timer);
    if (res.status === 304) {
      state.fetchedAt = Date.now();
      return false;
    }
    if (!res.ok) return false;
    const data = await res.json();
    const before = state.version;
    if (!apply(data)) return false;
    state.fetchedAt = Date.now();
    state.fromServer = true;
    try {
      fs.mkdirSync(path.dirname(cachePath()), { recursive: true });
      fs.writeFileSync(`${cachePath()}.tmp`, JSON.stringify(data));
      fs.renameSync(`${cachePath()}.tmp`, cachePath());
    } catch {
      // Only costs a refetch next launch.
    }
    const changed = state.version !== before;
    if (changed) for (const notify of listeners) notify();
    return changed;
  } catch {
    return false;
  }
}

export function onDynamicProvidersChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getDynamicProviders(): DynamicProviderSpec[] {
  ensureLoaded();
  return [...state.providers.values()];
}

export function getDynamicProvider(slug: string): DynamicProviderSpec | undefined {
  ensureLoaded();
  return state.providers.get(slug.toLowerCase());
}

export function getDynamicModel(modelId: string): DynamicModel | undefined {
  const parsed = parseDynamicModelId(modelId);
  if (!parsed) return undefined;
  return getDynamicProvider(parsed[0])?.models.find((m) => m.upstream === parsed[1]);
}

// ── Driver ──────────────────────────────────────────────────────────────────

/**
 * An AI SDK model factory for every server-defined provider. `resolveKey`
 * returns the user's key for a slug. Requests carry the spec's auth style and
 * extra headers, the provider's extra_body with the model's own on top, and
 * the upstream model id.
 */
export function createDynamicModelFactory(
  resolveKey: (slug: string) => string | undefined,
): (modelId: string) => unknown {
  return (modelId: string) => {
    const parsed = parseDynamicModelId(modelId);
    const spec = parsed ? getDynamicProvider(parsed[0]) : undefined;
    if (!parsed || !spec) {
      throw new Error(`Unknown Cortex provider model "${modelId}". Run \`cortex models\` to refresh the list.`);
    }
    const key = spec.authStyle === "none" ? KEYLESS_PLACEHOLDER : resolveKey(spec.slug);
    if (!key) {
      const hint = spec.keyPrefixHint ? ` (${spec.keyPrefixHint}…)` : "";
      const where = spec.signupUrl ? ` Get one at ${spec.signupUrl}.` : "";
      throw new Error(
        `No API key for ${spec.name}${hint}. Add it with /models or set ${dynamicKeyEnvName(spec.slug)}.${where}`,
      );
    }
    const headers: Record<string, string> = { ...spec.extraHeaders };
    if (spec.authStyle === "header") headers[spec.authHeaderName] = key;
    const model = spec.models.find((m) => m.upstream === parsed[1]);
    const extraBody = { ...spec.extraBody, ...(model?.extraBody ?? {}) };
    const provider = createOpenAICompatible({
      name: `cortex-${spec.slug}`,
      baseURL: spec.baseUrl,
      apiKey: spec.authStyle === "bearer" ? key : undefined,
      headers,
      ...(Object.keys(extraBody).length
        ? {
            fetch: async (input: string | URL | Request, init?: RequestInit) => {
              if (init?.body && typeof init.body === "string") {
                try {
                  init = { ...init, body: JSON.stringify({ ...extraBody, ...JSON.parse(init.body) }) };
                } catch {
                  // Not JSON: send as is.
                }
              }
              return fetch(input, init);
            },
          }
        : {}),
    });
    return provider(parsed[1]);
  };
}

/** Test hook. */
export function resetDynamicProvidersForTests(): void {
  Object.assign(state, { version: "", providers: new Map(), fetchedAt: 0, fromServer: false, loaded: false });
  listeners.clear();
}
