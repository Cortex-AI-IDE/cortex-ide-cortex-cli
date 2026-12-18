/**
 * MCP tool deferral, ported from Cortex Desktop's `_mcp_should_defer` /
 * `_mcp_active_definitions` / `_mcp_search` in `src/ai/agent_bridge.py`.
 *
 * The problem: every enabled MCP server contributes tool definitions to every
 * request. A browser server alone can add 25 tools with full JSON schemas, and
 * a few of those push each turn past what the context window can spare, so the
 * model starts compacting conversations that had barely begun.
 *
 * Desktop's fix is two-tier. Below a budget the tools are sent as usual. Above
 * it, the request carries only a search tool plus whatever the model has
 * already loaded, and the prompt lists every tool by NAME so nothing is
 * unreachable. The model calls the search tool first, the names land in a set
 * that persists across turns, and the real definitions arrive with the next
 * request.
 *
 * The number this module cannot know is the exact token cost of a schema, since
 * the client tools here carry zod schemas rather than serialised JSON. The
 * estimate below counts the description plus a per-tool allowance, which is
 * close enough for a budget whose whole point is "roughly this big".
 */

import type { ToolSet } from "ai";

/** Always allow this much: a few small servers are not worth a lookup turn. */
export const MCP_EAGER_FLOOR_TOKENS = 4_000;

/** Above the floor, the budget scales with the model's window. */
export const MCP_EAGER_FRACTION = 0.1;

/**
 * Never more than this, whatever the window. 10% of a 1M-token model is 100k,
 * so with four shared servers (85 tools, about 22k tokens of schemas) nothing
 * was deferred and every request, even "hi", carried them all. One small
 * server still fits; a browser or desktop-control server does not.
 */
export const MCP_EAGER_CEILING_TOKENS = 8_000;

/** Rough parameter-schema cost per tool, in tokens. */
const TOKENS_PER_TOOL_SCHEMA = 150;

/** Chars per token, the usual English approximation. */
const CHARS_PER_TOKEN = 4;

/** Bounds on a search, so a vague query cannot return the whole catalogue. */
export const MCP_SEARCH_DEFAULT_LIMIT = 5;
export const MCP_SEARCH_MAX_LIMIT = 25;

/** Length of an MCP tool's JSON schema, or null when it is not available synchronously. */
function schemaChars(tool: unknown): number | null {
  const schema = (tool as { inputSchema?: { jsonSchema?: unknown } } | null)?.inputSchema?.jsonSchema;
  if (!schema || typeof schema !== "object" || typeof (schema as { then?: unknown }).then === "function") return null;
  try {
    return JSON.stringify(schema).length;
  } catch {
    return null;
  }
}

export function estimateMcpTokens(tools: ToolSet): number {
  let tokens = 0;
  for (const [name, tool] of Object.entries(tools)) {
    const description = typeof tool?.description === "string" ? tool.description : "";
    const schema = schemaChars(tool);
    tokens +=
      Math.ceil((name.length + description.length) / CHARS_PER_TOKEN) +
      (schema === null ? TOKENS_PER_TOOL_SCHEMA : Math.ceil(schema / CHARS_PER_TOKEN));
  }
  return tokens;
}

export function shouldDeferMcp(tools: ToolSet, contextWindow?: number): boolean {
  const names = Object.keys(tools);
  if (names.length === 0) return false;
  const window = Number.isFinite(contextWindow) && (contextWindow ?? 0) > 0 ? (contextWindow as number) : 128_000;
  const budget = Math.min(
    MCP_EAGER_CEILING_TOKENS,
    Math.max(MCP_EAGER_FLOOR_TOKENS, Math.floor(window * MCP_EAGER_FRACTION)),
  );
  return estimateMcpTokens(tools) > budget;
}

/**
 * Tool names the user named in their message. In deferred mode those
 * definitions are not in the request, so finding them here loads them up front
 * and saves a whole lookup round trip.
 */
export function mentionedMcpTools(message: string, available: ReadonlySet<string>): Set<string> {
  const found = new Set<string>();
  if (!message || !/mcp/i.test(message)) return found;

  for (const match of message.matchAll(/\bmcp_[A-Za-z0-9_-]+__[A-Za-z0-9_.-]+/g)) {
    const name = match[0].replace(/\.$/, "");
    if (available.has(name)) found.add(name);
  }

  // "use the github mcp server" - match a server segment against every tool.
  for (const match of message.matchAll(/use the ([A-Za-z0-9_-]+) mcp server/gi)) {
    const server = match[1]?.toLowerCase();
    if (!server) continue;
    for (const name of available) {
      const parts = name.split("__");
      // runtime.ts names tools mcp_<server>__<tool>; mcp__<server>__<tool> is accepted too.
      const owner = parts[0] === "mcp" ? parts[1] : parts[0]?.replace(/^mcp_/, "");
      if (owner?.toLowerCase() === server) found.add(name);
    }
  }
  return found;
}

export interface McpDeferralPlan {
  /** Tools to put in this request. */
  tools: ToolSet;
  /** True when the model must search before calling anything else. */
  deferred: boolean;
  /** Every available tool name, so the prompt can list them all. */
  names: string[];
}

/**
 * Decide what this turn sends, and record anything the user named.
 *
 * `loaded` is mutated: names added here stay loaded for the rest of the
 * conversation, which is what makes a search result usable on the next turn.
 */
export function planMcpTools(options: {
  tools: ToolSet;
  contextWindow?: number;
  loaded: Set<string>;
  query?: string;
}): McpDeferralPlan {
  const { tools, contextWindow, loaded, query = "" } = options;
  const names = Object.keys(tools);
  if (names.length === 0) return { tools: {}, deferred: false, names: [] };

  for (const name of mentionedMcpTools(query, new Set(names))) loaded.add(name);

  if (!shouldDeferMcp(tools, contextWindow)) {
    return { tools, deferred: false, names };
  }

  // In load order, not catalogue order: a newly loaded tool goes last, so the
  // tools already sent keep their place and the provider's prompt cache holds.
  const selected: ToolSet = {};
  for (const name of loaded) {
    if (name in tools) selected[name] = tools[name];
  }
  return { tools: selected, deferred: true, names };
}

export interface McpSearchHit {
  name: string;
  description: string;
}

/**
 * Find tools by exact name (`select:a,b`, accepting the bare tool name too) or
 * by keywords. Scores a name hit above a description hit, as Desktop does.
 */
export function searchMcpTools(tools: ToolSet, query: string, limit = MCP_SEARCH_DEFAULT_LIMIT): McpSearchHit[] {
  const trimmed = (query ?? "").trim();
  if (!trimmed) return [];

  const rows = Object.entries(tools).map(([name, tool]) => ({
    name,
    description: typeof tool?.description === "string" ? tool.description : "",
  }));

  if (/^select:/i.test(trimmed)) {
    const wanted = trimmed
      .slice("select:".length)
      .split(",")
      .map((entry) => entry.trim())
      .filter(Boolean);
    const hits: McpSearchHit[] = [];
    for (const want of wanted) {
      for (const row of rows) {
        const bare = row.name.split("__").slice(2).join("__");
        if ((row.name === want || bare === want) && !hits.some((hit) => hit.name === row.name)) {
          hits.push(row);
        }
      }
    }
    return hits;
  }

  const terms = trimmed
    .toLowerCase()
    .split(/[\s,]+/)
    .filter(Boolean);
  const scored: Array<{ score: number; row: McpSearchHit }> = [];
  for (const row of rows) {
    const name = row.name.toLowerCase();
    const description = row.description.toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (name.includes(term)) score += 3;
      if (description.includes(term)) score += 1;
    }
    if (score > 0) scored.push({ score, row });
  }
  scored.sort((a, b) => b.score - a.score || a.row.name.localeCompare(b.row.name));

  const capped = Math.max(1, Math.min(limit, MCP_SEARCH_MAX_LIMIT));
  return scored.slice(0, capped).map((entry) => entry.row);
}

/** `mcp__github__list_issues` -> `github`, for grouping the prompt list. */
function serverOf(name: string): string {
  const parts = name.split("__");
  return parts.length === 3 ? (parts[1] ?? "mcp") : "mcp";
}

function toolOf(name: string): string {
  const parts = name.split("__");
  return parts.length === 3 ? (parts[2] ?? name) : name;
}

/**
 * The prompt section naming every MCP tool. Names only, so the block stays
 * small; the parameters come from the definition once loaded.
 */
export function formatMcpPromptSection(
  names: readonly string[],
  deferred: boolean,
  searchToolName = "mcp_tool_search",
): string {
  if (names.length === 0) return "";

  const byServer = new Map<string, string[]>();
  for (const name of names) {
    const server = serverOf(name);
    const list = byServer.get(server) ?? [];
    list.push(toolOf(name));
    byServer.set(server, list);
  }
  const block = [...byServer.entries()]
    .map(([server, tools]) => `  - \`${server}\` (${tools.length} tools): ${tools.join(", ")}`)
    .join("\n");

  const how = deferred
    ? [
        "These servers are connected. Their tools are listed by NAME only - the parameters are not loaded yet, to keep each request small:",
        block,
        `- Before the first call to any of these, load its definition with \`${searchToolName}\`: query \`select:mcp_<server>__<tool>\` (comma-separate several), or keywords such as \`screenshot element\`. The names are then in your function list from the next message on.`,
        "- Calling an MCP tool that has not been loaded is refused. Load it, then call it.",
      ].join("\n")
    : [
        "These servers are connected and every tool below is already in your function list with its parameters:",
        block,
        "- Call them directly as `mcp_<server>__<tool>`, the same way as any other tool.",
      ].join("\n");

  return ["## MCP tools (user-connected)", how].join("\n");
}
