/**
 * Web search and web fetch for every provider, following Cortex Desktop's
 * WebSearch / WebFetch tools (src/ai/agent_bridge.py).
 *
 * Search tries Desktop's tiers in order until one returns results: the user's
 * own SerpAPI key, DuckDuckGo's HTML results (no key), DuckDuckGo's instant
 * answers (no key), then the user's own Brave key. Cortex's server-paid SerpAPI
 * tier comes first in Desktop and is added once Cortex sign-in exists.
 */

import type { ToolResult } from "../types/index";
import { assertPublicFetchUrl } from "../utils/url-guard";

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

const SEARCH_TIMEOUT_MS = 12_000;
const FETCH_TIMEOUT_MS = 30_000;
const MAX_RESULTS = 10;
/** Desktop returns at most this much page text. */
export const FETCH_MAX_CHARS = 50_000;
const FETCH_MAX_BYTES = 5_000_000;
const BROWSER_UA =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

type Fetch = typeof fetch;

async function timedFetch(fetchImpl: Fetch, url: string, init: RequestInit, ms: number, signal?: AbortSignal) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ms);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

// ── HTML helpers ────────────────────────────────────────────────────────────

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+\d*);/gi, (match, name: string) => {
    if (name[0] === "#") {
      const code = name[1].toLowerCase() === "x" ? Number.parseInt(name.slice(2), 16) : Number(name.slice(1));
      return Number.isFinite(code) && code > 0 ? String.fromCodePoint(code) : match;
    }
    return ENTITIES[name.toLowerCase()] ?? match;
  });
}

function stripTags(html: string): string {
  return decodeEntities(html.replace(/<[^>]+>/g, ""))
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * The readable text of an HTML page: scripts, styles and page chrome (nav,
 * header, footer, aside, forms) removed, block elements on their own lines,
 * headings marked with #, entities decoded.
 */
export function htmlToText(html: string): { title: string; text: string } {
  const title = stripTags(html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1] ?? "");
  let body = html.match(/<body[^>]*>([\s\S]*)<\/body>/i)?.[1] ?? html;
  body = body
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<(script|style|noscript|svg|template|iframe)\b[\s\S]*?<\/\1>/gi, "")
    .replace(/<(nav|header|footer|aside|form)\b[\s\S]*?<\/\1>/gi, "");
  const main = body.match(/<(main|article)\b[^>]*>([\s\S]*?)<\/\1>/i)?.[2];
  if (main && stripTags(main).length > 200) body = main;
  const text = body
    .replace(/<h([1-6])[^>]*>([\s\S]*?)<\/h\1>/gi, (_, level: string, inner: string) => {
      return `\n\n${"#".repeat(Number(level))} ${stripTags(inner)}\n\n`;
    })
    .replace(/<li[^>]*>/gi, "\n- ")
    .replace(/<(br|hr)\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|section|tr|ul|ol|pre|blockquote|table|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "");
  const cleaned = decodeEntities(text)
    .split("\n")
    .map((line) => line.replace(/[ \t\f\v ]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  return { title, text: cleaned };
}

// ── Search tiers ────────────────────────────────────────────────────────────

/** DuckDuckGo wraps result links as //duckduckgo.com/l/?uddg=<real url>. */
function unwrapDuckDuckGoUrl(href: string): string {
  const decoded = decodeEntities(href);
  const uddg = decoded.match(/[?&]uddg=([^&]+)/)?.[1];
  if (uddg) return decodeURIComponent(uddg);
  return decoded.startsWith("//") ? `https:${decoded}` : decoded;
}

export function parseDuckDuckGoHtml(html: string): WebResult[] {
  const results: WebResult[] = [];
  const blocks = html.split(/<div[^>]+class="[^"]*\bresult\b[^"]*"/i).slice(1);
  for (const block of blocks) {
    const link = block.match(/<a[^>]+class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/i);
    if (!link) continue;
    const snippet = block.match(/class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(a|div|td)>/i)?.[1] ?? "";
    const url = unwrapDuckDuckGoUrl(link[1]);
    if (!/^https?:\/\//.test(url) || /duckduckgo\.com\/y\.js/.test(url)) continue; // skip ads
    results.push({ title: stripTags(link[2]), url, snippet: stripTags(snippet).slice(0, 300) });
    if (results.length >= MAX_RESULTS) break;
  }
  return results;
}

interface Tier {
  name: string;
  run: (query: string, fetchImpl: Fetch, signal?: AbortSignal) => Promise<WebResult[]>;
  available: () => boolean;
}

const TIERS: Tier[] = [
  {
    name: "serpapi",
    available: () => Boolean(process.env.SERPAPI_API_KEY),
    async run(query, fetchImpl, signal) {
      // POST with a form body, like Desktop: a GET would put the key in logged URLs.
      const res = await timedFetch(
        fetchImpl,
        "https://serpapi.com/search",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": "Cortex-CLI (web-search)" },
          body: new URLSearchParams({
            q: query,
            api_key: process.env.SERPAPI_API_KEY ?? "",
            engine: "google",
            num: String(MAX_RESULTS),
          }).toString(),
        },
        SEARCH_TIMEOUT_MS,
        signal,
      );
      if (!res.ok) throw new Error(`SerpAPI HTTP ${res.status}`);
      const data = (await res.json()) as {
        organic_results?: { title?: string; link?: string; snippet?: string }[];
        answer_box?: { title?: string; answer?: string; snippet?: string; link?: string };
      };
      const results: WebResult[] = [];
      const box = data.answer_box;
      if (box && (box.answer || box.snippet)) {
        results.push({
          title: box.title || "Answer",
          url: box.link ?? "",
          snippet: (box.answer || box.snippet || "").slice(0, 300),
        });
      }
      for (const r of (data.organic_results ?? []).slice(0, MAX_RESULTS)) {
        results.push({ title: r.title ?? "", url: r.link ?? "", snippet: (r.snippet ?? "").slice(0, 300) });
      }
      return results;
    },
  },
  {
    name: "duckduckgo",
    available: () => true,
    async run(query, fetchImpl, signal) {
      const res = await timedFetch(
        fetchImpl,
        "https://html.duckduckgo.com/html/",
        {
          method: "POST",
          headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": BROWSER_UA },
          body: new URLSearchParams({ q: query }).toString(),
        },
        SEARCH_TIMEOUT_MS,
        signal,
      );
      if (!res.ok) throw new Error(`DuckDuckGo HTTP ${res.status}`);
      return parseDuckDuckGoHtml(await res.text());
    },
  },
  {
    name: "duckduckgo-instant",
    available: () => true,
    async run(query, fetchImpl, signal) {
      const url = `https://api.duckduckgo.com/?${new URLSearchParams({ q: query, format: "json", no_html: "1", skip_disambig: "1" })}`;
      const res = await timedFetch(
        fetchImpl,
        url,
        { headers: { "User-Agent": BROWSER_UA } },
        SEARCH_TIMEOUT_MS,
        signal,
      );
      if (!res.ok) throw new Error(`DuckDuckGo Instant HTTP ${res.status}`);
      const data = (await res.json()) as {
        Heading?: string;
        AbstractText?: string;
        AbstractURL?: string;
        RelatedTopics?: { Text?: string; FirstURL?: string }[];
      };
      const results: WebResult[] = [];
      if (data.AbstractText) {
        results.push({
          title: data.Heading || query,
          url: data.AbstractURL ?? "",
          snippet: data.AbstractText.slice(0, 300),
        });
      }
      for (const topic of data.RelatedTopics ?? []) {
        if (!topic.Text || !topic.FirstURL) continue;
        results.push({
          title: topic.Text.split(" - ")[0].slice(0, 120),
          url: topic.FirstURL,
          snippet: topic.Text.slice(0, 300),
        });
        if (results.length >= MAX_RESULTS) break;
      }
      return results;
    },
  },
  {
    name: "brave",
    available: () => Boolean(process.env.BRAVE_API_KEY),
    async run(query, fetchImpl, signal) {
      const url = `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({ q: query, count: String(MAX_RESULTS) })}`;
      const res = await timedFetch(
        fetchImpl,
        url,
        { headers: { Accept: "application/json", "X-Subscription-Token": process.env.BRAVE_API_KEY ?? "" } },
        SEARCH_TIMEOUT_MS,
        signal,
      );
      if (!res.ok) throw new Error(`Brave HTTP ${res.status}`);
      const data = (await res.json()) as {
        web?: { results?: { title?: string; url?: string; description?: string }[] };
      };
      return (data.web?.results ?? []).slice(0, MAX_RESULTS).map((r) => ({
        title: stripTags(r.title ?? ""),
        url: r.url ?? "",
        snippet: stripTags(r.description ?? "").slice(0, 300),
      }));
    },
  },
];

export async function webSearch(
  query: string,
  options: { signal?: AbortSignal; fetchImpl?: Fetch } = {},
): Promise<ToolResult> {
  const q = query.trim();
  if (!q) return { success: false, error: "web search needs a query." };
  const fetchImpl = options.fetchImpl ?? fetch;
  const errors: string[] = [];
  for (const tier of TIERS) {
    if (!tier.available()) continue;
    try {
      const results = (await tier.run(q, fetchImpl, options.signal)).filter((r) => r.title || r.snippet);
      if (results.length) {
        const lines = results.map((r, i) => `${i + 1}. ${r.title}\n   ${r.url}\n   ${r.snippet}`.trimEnd());
        return { success: true, output: `Web results for "${q}" (via ${tier.name}):\n\n${lines.join("\n\n")}` };
      }
      errors.push(`${tier.name}: no results`);
    } catch (err) {
      if (options.signal?.aborted) return { success: false, error: "Web search was cancelled." };
      errors.push(`${tier.name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return {
    success: false,
    error: `No web results for "${q}" (${errors.join("; ")}). Set SERPAPI_API_KEY or BRAVE_API_KEY for more reliable search.`,
  };
}

// ── Fetch ───────────────────────────────────────────────────────────────────

export async function webFetch(
  rawUrl: string,
  options: { signal?: AbortSignal; fetchImpl?: Fetch } = {},
): Promise<ToolResult> {
  let url = rawUrl.trim();
  if (!url) return { success: false, error: "web fetch needs a URL." };
  if (!/^https?:\/\//i.test(url)) {
    if (/^[a-z][a-z0-9+.-]*:/i.test(url)) return { success: false, error: "Only http and https URLs can be fetched." };
    url = `https://${url}`;
  }
  try {
    let current = await assertPublicFetchUrl(url);
    let requestUrl = url;
    let res: Response | undefined;
    // Follow redirects manually so every hop is re-validated against the
    // private-address guard; redirect:"follow" would let a public URL bounce
    // to an internal one.
    for (let hop = 0; hop < 5; hop++) {
      res = await timedFetch(
        options.fetchImpl ?? fetch,
        requestUrl,
        {
          headers: {
            "User-Agent": BROWSER_UA,
            Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
            "Accept-Language": "en-US,en;q=0.9",
          },
          redirect: "manual",
        },
        FETCH_TIMEOUT_MS,
        options.signal,
      );
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) break;
        current = await assertPublicFetchUrl(new URL(location, current).href);
        requestUrl = current.href;
        continue;
      }
      break;
    }
    if (!res) return { success: false, error: `Failed to fetch ${url}: no response.` };
    if (!res.ok) return { success: false, error: `Failed to fetch ${url}: HTTP ${res.status}` };
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const isText = !type || /text\/|json|xml|javascript/.test(type);
    if (!isText) return { success: false, error: `${url} is not a text page (${type}).` };
    const buffer = await res.arrayBuffer();
    const raw = new TextDecoder("utf-8", { fatal: false }).decode(buffer.slice(0, FETCH_MAX_BYTES));
    let title = "";
    let content = raw;
    if (type.includes("html") || /<html[\s>]/i.test(raw.slice(0, 2000))) {
      ({ title, text: content } = htmlToText(raw));
    }
    if (!content.trim()) content = "No readable text content found on this page.";
    const clipped =
      content.length > FETCH_MAX_CHARS
        ? `${content.slice(0, FETCH_MAX_CHARS)}\n\n[truncated at ${FETCH_MAX_CHARS} characters]`
        : content;
    const finalUrl = res.url || requestUrl;
    return { success: true, output: `${title ? `# ${title}\n` : ""}${finalUrl}\n\n${clipped}` };
  } catch (err) {
    if (options.signal?.aborted) return { success: false, error: "Web fetch was cancelled." };
    return { success: false, error: `Failed to fetch ${url}: ${err instanceof Error ? err.message : String(err)}` };
  }
}
