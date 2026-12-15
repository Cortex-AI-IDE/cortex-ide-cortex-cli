import { createHash } from "node:crypto";
import { providerKeyName, readSharedEndpoint, writeSharedEndpoint } from "../utils/shared-state";
import type { ProviderId } from "./registry";

/**
 * Alibaba and MiMo keys work on exactly one server: the region and plan they
 * were created for. A key on any other server gets 401 "Invalid API key". The
 * prefix tells the plan but not the region, so the CLI tries the servers the
 * prefix allows and keeps the one that accepts the key.
 *
 * Servers, in preference order, from the providers' own documentation:
 * - Alibaba sk-sp- (Token Plan, then Coding Plan): Singapore, then Beijing.
 * - Alibaba sk- (pay-as-you-go): Singapore, Beijing, Virginia, Hong Kong.
 * - MiMo tp-/ttp- (Token Plan): Singapore, China, Europe. MiMo sk-: one server.
 * DeepSeek and the rest have one server, so nothing is tried for them.
 */
const QWEN_PLAN = [
  "https://token-plan.ap-southeast-1.maas.aliyuncs.com/compatible-mode/v1",
  "https://token-plan.cn-beijing.maas.aliyuncs.com/compatible-mode/v1",
  "https://coding-intl.dashscope.aliyuncs.com/v1",
  "https://coding.dashscope.aliyuncs.com/v1",
];
const QWEN_PAYG = [
  "https://dashscope-intl.aliyuncs.com/compatible-mode/v1",
  "https://dashscope.aliyuncs.com/compatible-mode/v1",
  "https://dashscope-us.aliyuncs.com/compatible-mode/v1",
  "https://cn-hongkong.dashscope.aliyuncs.com/compatible-mode/v1",
];
const MIMO_PLAN = [
  "https://token-plan-sgp.xiaomimimo.com/v1",
  "https://token-plan-cn.xiaomimimo.com/v1",
  "https://token-plan-ams.xiaomimimo.com/v1",
];
const MIMO_PAYG = ["https://api.xiaomimimo.com/v1"];

/** The servers a key with this prefix can belong to, most likely first. */
export function endpointCandidates(provider: ProviderId, apiKey: string): string[] {
  const key = apiKey.trim();
  if (provider === "qwen") return key.startsWith("sk-sp-") ? QWEN_PLAN : QWEN_PAYG;
  if (provider === "mimo") return /^t?tp-/.test(key) ? MIMO_PLAN : MIMO_PAYG;
  return [];
}

/** Every server this module may pick for `provider`: a saved URL equal to one is not a user's own choice. */
export function isKnownEndpoint(provider: ProviderId, baseUrl: string): boolean {
  const all =
    provider === "qwen" ? [...QWEN_PLAN, ...QWEN_PAYG] : provider === "mimo" ? [...MIMO_PLAN, ...MIMO_PAYG] : [];
  return all.includes(baseUrl.replace(/\/+$/, ""));
}

function entryName(provider: ProviderId, apiKey: string): string {
  const fingerprint = createHash("sha256").update(apiKey.trim()).digest("hex").slice(0, 16);
  return `${providerKeyName(provider)}:${fingerprint}`;
}

const remembered = new Map<string, string>();

/** The server this key was found to work on, if it has been checked before (here or in Desktop). */
export function knownEndpoint(provider: ProviderId, apiKey: string): string | undefined {
  if (endpointCandidates(provider, apiKey).length < 2) return undefined;
  const entry = entryName(provider, apiKey);
  const cached = remembered.get(entry);
  if (cached) return cached;
  try {
    const stored = readSharedEndpoint(entry);
    if (stored && endpointCandidates(provider, apiKey).includes(stored)) {
      remembered.set(entry, stored);
      return stored;
    }
  } catch {
    /* an unreadable file only means checking again */
  }
  return undefined;
}

const PROBE_TIMEOUT_MS = 8_000;

/**
 * Whether `baseUrl` accepts the key. The request has no messages, so it is
 * never run and never billed: the server checks the key first, answering 401
 * or 403 for a key from elsewhere and 400/404 (bad request) for its own.
 */
async function acceptsKey(
  baseUrl: string,
  apiKey: string,
  fetchImpl: typeof fetch,
  cancel: AbortSignal,
): Promise<boolean> {
  try {
    const response = await fetchImpl(`${baseUrl}/chat/completions`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey.trim()}`, "Content-Type": "application/json" },
      body: JSON.stringify({ model: "cortex-key-check", messages: [] }),
      signal: AbortSignal.any([cancel, AbortSignal.timeout(PROBE_TIMEOUT_MS)]),
    });
    await response.body?.cancel().catch(() => {});
    return response.status !== 401 && response.status !== 403 && response.status < 500;
  } catch {
    return false;
  }
}

/** Keys no server accepted, so a bad key is not re-checked on every turn. */
const rejected = new Map<string, number>();
const RECHECK_REJECTED_MS = 5 * 60_000;
/** One check per key at a time: a second caller waits for the first. */
const inflight = new Map<string, Promise<string | undefined>>();

/**
 * Ask every candidate at once and settle on the first that accepts the key; the
 * rest are cancelled. A key is valid on one server only, so the first yes is
 * the answer, and a slow or unreachable server never holds it up.
 */
function firstAccepting(candidates: string[], apiKey: string, fetchImpl: typeof fetch): Promise<string | undefined> {
  const cancel = new AbortController();
  return new Promise((resolve) => {
    let pending = candidates.length;
    for (const url of candidates) {
      void acceptsKey(url, apiKey, fetchImpl, cancel.signal).then((ok) => {
        pending -= 1;
        if (ok) {
          cancel.abort();
          resolve(url);
        } else if (pending === 0) {
          resolve(undefined);
        }
      });
    }
  });
}

/**
 * Find and remember the server for this key. Returns it, or undefined when the
 * provider has a single server or no server accepted the key (offline, or a
 * wrong key, which the chat request then reports as usual).
 */
export function detectEndpoint(
  provider: ProviderId,
  apiKey: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string | undefined> {
  const candidates = endpointCandidates(provider, apiKey);
  if (candidates.length < 2 || !apiKey.trim()) return Promise.resolve(undefined);
  const known = knownEndpoint(provider, apiKey);
  if (known) return Promise.resolve(known);
  const entry = entryName(provider, apiKey);
  const failedAt = rejected.get(entry);
  if (failedAt && Date.now() - failedAt < RECHECK_REJECTED_MS) return Promise.resolve(undefined);
  const running = inflight.get(entry);
  if (running) return running;

  const check = firstAccepting(candidates, apiKey, fetchImpl).then((found) => {
    inflight.delete(entry);
    if (!found) {
      rejected.set(entry, Date.now());
      return undefined;
    }
    remembered.set(entry, found);
    try {
      writeSharedEndpoint(entry, found);
    } catch {
      /* remembered for this run at least */
    }
    return found;
  });
  inflight.set(entry, check);
  return check;
}
