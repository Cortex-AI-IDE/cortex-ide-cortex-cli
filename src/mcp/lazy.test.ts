import { describe, expect, it } from "vitest";
import {
  describeMcpTool,
  formatLazyMcpSection,
  onlyNamesServers,
  serverOfTool,
  serversForQuery,
  serversNamedIn,
  withoutServerNames,
} from "./lazy";

const servers = [
  { id: "playwright", label: "playwright" },
  { id: "chrome-devtools", label: "Chrome DevTools" },
  { id: "context7", label: "context7" },
];

describe("on-demand MCP helpers", () => {
  it("finds servers the user or model named, and nothing for an ordinary message", () => {
    expect(serversNamedIn("use context7 for the react docs", servers).map((s) => s.id)).toEqual(["context7"]);
    expect(serversNamedIn("open it in chrome devtools", servers).map((s) => s.id)).toEqual(["chrome-devtools"]);
    expect(serversNamedIn("hi", servers)).toEqual([]);
  });

  it("maps select: tool names to their server", () => {
    expect(serverOfTool("mcp_chrome-devtools__take_screenshot", servers)?.id).toBe("chrome-devtools");
    expect(serversForQuery("select:mcp_playwright__browser_click", servers).map((s) => s.id)).toEqual(["playwright"]);
    expect(serversForQuery("screenshot element", servers)).toEqual([]);
  });

  it("tells a bare server name apart from a keyword search", () => {
    expect(onlyNamesServers("playwright", servers)).toBe(true);
    expect(onlyNamesServers("playwright mcp server", servers)).toBe(true);
    expect(onlyNamesServers("playwright screenshot", servers)).toBe(false);
    expect(onlyNamesServers("select:mcp_playwright__click", servers)).toBe(false);
    expect(withoutServerNames("playwright screenshot", servers)).toBe("screenshot");
  });

  it("describes a tool with its parameters for mcp_call", () => {
    const text = describeMcpTool("mcp_context7__query-docs", {
      description: "Query docs",
      inputSchema: { jsonSchema: { type: "object", properties: { q: { type: "string" } } } },
    } as never);
    expect(text).toContain("mcp_context7__query-docs: Query docs");
    expect(text).toContain('"q":{"type":"string"}');
  });

  it("lists configured servers in the prompt without starting them", () => {
    expect(formatLazyMcpSection([], [], false)).toBe("");
    const text = formatLazyMcpSection(servers, [], false);
    expect(text).toContain("`chrome-devtools` (Chrome DevTools)");
    expect(text).toContain("mcp_tool_search");
    expect(text).toContain("mcp_call");
    expect(text).not.toContain("Started this session");
    expect(formatLazyMcpSection(servers, ["mcp_context7__query-docs"], false)).toContain(
      "already in your function list: mcp_context7__query-docs",
    );
  });

  it("omits the label when it repeats the id, and marks deferred tools", () => {
    const text = formatLazyMcpSection([{ id: "playwright", label: "playwright" }], [], true);
    expect(text).toContain("`playwright`");
    expect(text).not.toContain("(playwright)");
    expect(formatLazyMcpSection(servers, ["mcp_playwright__browser_click"], true)).toContain(
      "parameters not loaded; search before calling",
    );
  });

  it("truncates an oversized schema and survives a circular one", () => {
    const big = describeMcpTool("mcp_x__big", {
      description: "Big",
      inputSchema: { jsonSchema: { type: "object", blob: "x".repeat(4000) } },
    } as never);
    expect(big).toContain("\u2026");

    const circular: Record<string, unknown> = { type: "object" };
    circular.self = circular;
    const text = describeMcpTool("mcp_x__loop", {
      description: "Loop",
      inputSchema: { jsonSchema: circular },
    } as never);
    expect(text).toContain("mcp_x__loop: Loop");
    expect(text).not.toContain("parameters:");
  });

  it("treats a missing description and schema as an empty tool", () => {
    expect(describeMcpTool("mcp_x__bare", {} as never)).toBe("- mcp_x__bare: ");
  });

  it("returns nothing for empty text and skips unknown select: names", () => {
    expect(serversNamedIn("", servers)).toEqual([]);
    expect(serversForQuery("select:mcp_unknown__tool", servers)).toEqual([]);
    expect(serversForQuery("select:mcp_playwright__a, mcp_context7__b", servers).map((s) => s.id)).toEqual([
      "playwright",
      "context7",
    ]);
    expect(serversForQuery("playwright", servers).map((s) => s.id)).toEqual(["playwright"]);
  });
});
