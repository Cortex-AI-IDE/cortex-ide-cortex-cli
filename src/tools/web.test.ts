import { afterEach, describe, expect, it, vi } from "vitest";
import { FETCH_MAX_CHARS, htmlToText, parseDuckDuckGoHtml, webFetch, webSearch } from "./web";

// Keep fetch tests hermetic: the SSRF guard resolves hostnames before fetching.
vi.mock("node:dns/promises", () => ({
  lookup: vi.fn(async () => [{ address: "93.184.216.34", family: 4 }]),
}));

const DDG_HTML = `
<div class="result results_links results_links_deep web-result">
  <h2 class="result__title"><a rel="nofollow" class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fbun.sh%2Fdocs&amp;rut=abc">Bun <b>Docs</b></a></h2>
  <a class="result__snippet" href="#">Bun is a fast &amp; complete JavaScript runtime.</a>
</div>
<div class="result results_links">
  <a class="result__a" href="https://duckduckgo.com/y.js?ad_domain=ads.example">Sponsored</a>
</div>
<div class="result results_links">
  <a class="result__a" href="https://vitest.dev/">Vitest</a>
  <div class="result__snippet">Next generation testing framework.</div>
</div>`;

function response(body: string, init: { status?: number; type?: string; url?: string } = {}) {
  const res = new Response(body, {
    status: init.status ?? 200,
    headers: { "content-type": init.type ?? "text/html; charset=utf-8" },
  });
  if (init.url) Object.defineProperty(res, "url", { value: init.url });
  return res;
}

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("parseDuckDuckGoHtml", () => {
  it("unwraps DuckDuckGo redirect links, decodes text, and skips ads", () => {
    expect(parseDuckDuckGoHtml(DDG_HTML)).toEqual([
      { title: "Bun Docs", url: "https://bun.sh/docs", snippet: "Bun is a fast & complete JavaScript runtime." },
      { title: "Vitest", url: "https://vitest.dev/", snippet: "Next generation testing framework." },
    ]);
  });
});

describe("htmlToText", () => {
  it("keeps the readable content and drops scripts and page chrome", () => {
    const { title, text } = htmlToText(`<html><head><title>Guide &amp; API</title><style>.x{}</style></head>
      <body><nav>Home | Blog</nav><script>alert(1)</script>
      <main><h1>Install</h1><p>Run <code>bun add</code>&nbsp;now.</p><ul><li>fast</li><li>small</li></ul>
      <p>${"More detail. ".repeat(20)}</p></main><footer>© 2026</footer></body></html>`);
    expect(title).toBe("Guide & API");
    expect(text).toContain("# Install");
    expect(text).toContain("Run bun add now.");
    expect(text).toContain("- fast\n- small");
    expect(text).not.toMatch(/Home \| Blog|alert|©/);
  });
});

describe("webSearch", () => {
  it("uses DuckDuckGo when no search keys are set", async () => {
    for (const name of ["SERPAPI_API_KEY", "BRAVE_API_KEY"]) vi.stubEnv(name, "");
    const fetchImpl = vi.fn().mockResolvedValue(response(DDG_HTML));
    const result = await webSearch("bun docs", { fetchImpl });
    expect(result.success).toBe(true);
    expect(result.output).toContain("via duckduckgo");
    expect(result.output).toContain("https://bun.sh/docs");
    expect(fetchImpl.mock.calls[0][0]).toBe("https://html.duckduckgo.com/html/");
  });

  it("tries the user's SerpAPI key first and keeps the key out of the URL", async () => {
    vi.stubEnv("SERPAPI_API_KEY", "serp-secret");
    vi.stubEnv("BRAVE_API_KEY", "");
    const fetchImpl = vi.fn().mockResolvedValue(
      response(JSON.stringify({ organic_results: [{ title: "Bun", link: "https://bun.sh", snippet: "runtime" }] }), {
        type: "application/json",
      }),
    );
    const result = await webSearch("bun", { fetchImpl });
    expect(result.output).toContain("via serpapi");
    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe("https://serpapi.com/search");
    expect(url).not.toContain("serp-secret");
    expect(String(init.body)).toContain("api_key=serp-secret");
  });

  it("falls through tiers and reports every failure when nothing works", async () => {
    for (const name of ["SERPAPI_API_KEY", "BRAVE_API_KEY"]) vi.stubEnv(name, "");
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(response("<html>blocked</html>"))
      .mockRejectedValueOnce(new Error("offline"));
    const result = await webSearch("anything", { fetchImpl });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/duckduckgo: no results; duckduckgo-instant: offline/);
    expect(result.error).toContain("SERPAPI_API_KEY");
  });
});

describe("webFetch", () => {
  it("returns a page's title and readable text", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(
        response("<html><title>Hello</title><body><p>World</p></body></html>", { url: "https://x.dev/" }),
      );
    const result = await webFetch("x.dev", { fetchImpl });
    expect(fetchImpl.mock.calls[0][0]).toBe("https://x.dev");
    expect(result).toEqual({ success: true, output: "# Hello\nhttps://x.dev/\n\nWorld" });
  });

  it("refuses cloud metadata and LAN addresses", async () => {
    const result = await webFetch("http://169.254.169.254/latest/meta-data/");
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/private/);
  });

  it("refuses a redirect into a private address", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue(new Response("", { status: 302, headers: { location: "http://10.0.0.5/" } }));
    const result = await webFetch("https://93.184.216.34/", { fetchImpl });
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/private/);
  });

  it("refuses non-http schemes and binary content, and caps long pages", async () => {
    expect((await webFetch("file:///etc/passwd")).error).toMatch(/Only http and https/);
    const binary = vi.fn().mockResolvedValue(response("PNG", { type: "image/png" }));
    expect((await webFetch("https://x.dev/a.png", { fetchImpl: binary })).error).toMatch(/not a text page/);
    const long = vi.fn().mockResolvedValue(response("a".repeat(FETCH_MAX_CHARS + 10), { type: "text/plain" }));
    expect((await webFetch("https://x.dev/big.txt", { fetchImpl: long })).output).toContain(
      "[truncated at 50000 characters]",
    );
  });
});
