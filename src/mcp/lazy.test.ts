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
});
