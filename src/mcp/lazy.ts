import type { ToolSet } from "ai";
import type { McpServerConfig } from "../utils/settings";
import { mcpToolPrefix } from "./runtime";

/**
 * MCP servers start only when a turn needs them. Starting every configured
 * server when the CLI opened, and connecting all of them before every message,
 * cost seconds and memory for servers most turns never used. The model starts
 * one through `mcp_tool_search`, and can call its tools in the same turn
 * through `mcp_call`, because the AI SDK fixes a turn's tool list up front.
 */

type ServerRef = Pick<McpServerConfig, "id" | "label">;

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9_.-]+/)
      .filter(Boolean),
  );
}

/** Servers whose id or label appears as a word in `text`. */
export function serversNamedIn<T extends ServerRef>(text: string, servers: readonly T[]): T[] {
  if (!text) return [];
  const said = words(text);
  const lower = text.toLowerCase();
  return servers.filter((server) => {
    const id = server.id.toLowerCase();
    const label = server.label.toLowerCase();
    return said.has(id) || (label.length > 2 && lower.includes(label));
  });
}

/** The server a tool name such as `mcp_playwright__browser_click` belongs to. */
export function serverOfTool<T extends ServerRef>(name: string, servers: readonly T[]): T | undefined {
  return servers.find((server) => name.startsWith(`${mcpToolPrefix(server)}__`));
}

/**
 * Which servers a search should start: the ones named by `select:` tool names
 * or in the keywords. Empty means none was named, so the caller starts all.
 */
export function serversForQuery<T extends ServerRef>(query: string, servers: readonly T[]): T[] {
  const trimmed = query.trim();
  if (/^select:/i.test(trimmed)) {
    const found = new Set<T>();
    for (const name of trimmed.slice("select:".length).split(",")) {
      const server = serverOfTool(name.trim(), servers);
      if (server) found.add(server);
    }
    return [...found];
  }
  return serversNamedIn(trimmed, servers);
}

/** True when the keywords only name servers: list their tools instead of searching. */
export function onlyNamesServers(query: string, servers: readonly ServerRef[]): boolean {
  if (/^select:/i.test(query.trim())) return false;
  const named = serversNamedIn(query, servers).flatMap((server) => [
    ...words(server.id),
    ...words(server.label),
    "mcp",
    "server",
  ]);
  const rest = [...words(query)].filter((word) => !named.includes(word));
  return rest.length === 0 && named.length > 0;
}

/** The keywords with the server names taken out, so they do not match every tool's prefix. */
export function withoutServerNames(query: string, servers: readonly ServerRef[]): string {
  const ids = new Set(servers.map((server) => server.id.toLowerCase()));
  return query
    .split(/\s+/)
    .filter((word) => !ids.has(word.toLowerCase()))
    .join(" ");
}

const MAX_SCHEMA_CHARS = 1_500;

/** One tool as text: name, description and its parameter schema, for `mcp_call`. */
export function describeMcpTool(name: string, tool: ToolSet[string]): string {
  const description = typeof tool?.description === "string" ? tool.description : "";
  const schema = (tool as { inputSchema?: { jsonSchema?: unknown } }).inputSchema?.jsonSchema;
  let params = "";
  if (schema && typeof schema === "object") {
    try {
      const text = JSON.stringify(schema);
      params = text.length > MAX_SCHEMA_CHARS ? `${text.slice(0, MAX_SCHEMA_CHARS)}…` : text;
    } catch {
      params = "";
    }
  }
  return `- ${name}: ${description}${params ? `\n  parameters: ${params}` : ""}`;
}

/** The system-prompt section: configured servers by name, and what has started. */
export function formatLazyMcpSection(
  servers: readonly ServerRef[],
  startedTools: readonly string[],
  deferred: boolean,
): string {
  if (servers.length === 0) return "";
  const list = servers
    .map((server) =>
      server.label && server.label !== server.id ? `\`${server.id}\` (${server.label})` : `\`${server.id}\``,
    )
    .join(", ");
  const lines = [
    "## MCP servers (user-connected)",
    `Configured: ${list}. A server starts only when you need it; starting one takes a few seconds, so do not start servers the task does not need.`,
    "- To use one, call `mcp_tool_search` with the server name and what you need (for example `playwright screenshot`). It starts the server and returns matching tools with their parameters.",
    "- Call a returned tool in the same turn with `mcp_call` ({ name, arguments }). From the next message the tools you found are also in your function list directly.",
  ];
  if (startedTools.length > 0) {
    lines.push(
      deferred
        ? `- Started this session (${startedTools.length} tools, parameters not loaded; search before calling): ${startedTools.join(", ")}`
        : `- Started this session, already in your function list: ${startedTools.join(", ")}`,
    );
  }
  return lines.join("\n");
}
