/**
 * SSRF guard for LLM-directed web fetches. Injected repo/web content can steer
 * the model at internal targets (cloud metadata first among them), so every
 * fetch URL — and every redirect hop — is resolved and checked before the
 * request goes out.
 *
 * Loopback is deliberately allowed: the agent already has host shell access,
 * and fetching your own dev server is a normal verify workflow. The guard
 * blocks the ranges that would add reach the agent does not already have.
 *
 * Residual TOCTOU: fetch re-resolves DNS after this check, so a short-TTL
 * rebinding record could still slip through. Full mitigation needs connecting
 * to the pinned IP; acceptable for a local CLI tool, documented here.
 */
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

function isPrivateV4(ip: string): boolean {
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((p) => !Number.isInteger(p) || p < 0 || p > 255)) return false;
  const [a, b] = parts;
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 192 && b === 0) ||
    (a === 198 && (b === 18 || b === 19)) ||
    (a === 198 && b === 51) ||
    (a === 203 && b === 0) ||
    a >= 224
  );
}

function isPrivateV6(ip: string): boolean {
  const lower = ip.toLowerCase();
  const mapped = lower.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (mapped) return isPrivateV4(mapped[1]);
  if (lower === "::" || lower === "::1") return true;
  if (lower.startsWith("2001:db8")) return true; // documentation range
  const first = lower.split(":")[0];
  return (
    /^f[cd]/.test(first) || // fc00::/7 unique-local
    /^fe[89ab]/.test(first) || // fe80::/10 link-local
    /^fe[cdef]/.test(first) || // fec0::/10 deprecated site-local
    /^ff/.test(first) // multicast
  );
}

/** Pure classification: is this IP literal in a private/reserved range? */
export function isPrivateAddress(ip: string): boolean {
  const version = isIP(ip);
  if (version === 4) return isPrivateV4(ip);
  if (version === 6) return isPrivateV6(ip);
  return false;
}

function isLoopbackAddress(ip: string): boolean {
  return ip === "::1" || ip.startsWith("127.");
}

function isLoopbackHost(host: string): boolean {
  return host === "localhost" || host.endsWith(".localhost") || isLoopbackAddress(host);
}

/**
 * Validate a fetch URL: http(s) only, and no resolved address in a blocked
 * private/reserved range (loopback excepted). Throws with a user-facing reason.
 */
export async function assertPublicFetchUrl(rawUrl: string): Promise<URL> {
  const url = new URL(rawUrl);
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("Only http and https URLs can be fetched.");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) {
    if (isPrivateAddress(host) && !isLoopbackAddress(host)) {
      throw new Error(`Refusing to fetch a private/internal address: ${host}`);
    }
    return url;
  }
  if (isLoopbackHost(host)) return url;
  if (host.endsWith(".local") || host.endsWith(".internal")) {
    throw new Error(`Refusing to fetch a private/internal host: ${host}`);
  }
  let addrs: Array<{ address: string }>;
  try {
    addrs = await lookup(host, { all: true, verbatim: true });
  } catch {
    throw new Error(`Cannot resolve host: ${host}`);
  }
  if (addrs.some((a) => isPrivateAddress(a.address) && !isLoopbackAddress(a.address))) {
    throw new Error(`Refusing to fetch ${host}: it resolves to a private/internal address.`);
  }
  return url;
}
