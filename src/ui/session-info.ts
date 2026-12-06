import type { NormalizedLspSettings } from "../lsp/types";
import type { ChatEntry, ToolCall } from "../types/index";
import type { ContextStats } from "./composer";

/**
 * Pure view model for the right-hand session info panel. It formats the
 * session's live state into display lines without touching React, the
 * terminal, or the database. The caller gathers the data; this module only
 * decides how it reads.
 */

export interface SessionCost {
  /** Cost in millionths of a US dollar, as stored in usage_events. */
  costMicros: number;
}

export interface SessionInfoInput {
  title: string;
  context: ContextStats | null;
  cost: SessionCost | null;
  lsp: NormalizedLspSettings | null;
  cwd: string;
  branch: string | null;
  version: string;
  /** Skills switched on for this session. Omitted when the list is empty. */
  skills?: string[];
  /** MCP servers actually used by this session's tool calls. */
  mcp?: string[];
}

export interface SessionInfoLine {
  label: string;
  value: string;
}

export interface SessionInfoModel {
  title: string;
  context: SessionInfoLine[];
  lsp: SessionInfoLine[];
  skills: SessionInfoLine[];
  mcp: SessionInfoLine[];
  footer: SessionInfoLine[];
}

/** "10,200 tokens" — thousands separated, never rounded to K. */
export function formatFullTokenCount(tokens: number): string {
  return Math.max(0, Math.round(tokens)).toLocaleString("en-US");
}

/** "$0.00" from millionths of a dollar. Rounds only at the cent boundary. */
export function formatCost(costMicros: number): string {
  const dollars = (Math.max(0, costMicros) || 0) / 1_000_000;
  return `$${dollars.toFixed(2)}`;
}

/** "1% used" — clamped to 0-100 so a stale estimate cannot show 120%. */
export function formatPercentUsed(ratioUsed: number): string {
  const pct = Math.max(0, Math.min(1, ratioUsed)) * 100;
  return `${Math.round(pct)}% used`;
}

/**
 * Enabled language servers. Built-ins count when they are not explicitly
 * disabled; custom servers count when enabled. This mirrors
 * createRuntimeLspDefinitions.
 */
export function enabledLspServerCount(settings: NormalizedLspSettings | null): number {
  if (!settings || !settings.enabled) return 0;
  const builtins = Object.values(settings.builtins).filter((s) => s && s.enabled !== false).length;
  const custom = (settings.servers ?? []).filter((s) => s.enabled !== false).length;
  return builtins + custom;
}

/**
 * "enabled · 2 servers" for the value beside the "LSP" label. No "LSP" prefix:
 * the panel already prints the label, and the old value produced "LSP LSP".
 */
export function describeLsp(settings: NormalizedLspSettings | null): string {
  const total = enabledLspServerCount(settings);
  if (!settings || !settings.enabled) return "disabled";
  if (total === 0) return "enabled · no servers";
  return `enabled · ${total} ${total === 1 ? "server" : "servers"}`;
}

/** Replace the home directory prefix with "~" for a compact cwd line. */
export function formatCwd(cwd: string, home: string): string {
  if (!home) return cwd;
  if (cwd === home) return "~";
  if (cwd.startsWith(`${home}/`)) return `~${cwd.slice(home.length)}`;
  return cwd;
}

/** "Cortex 1.1.26". */
export function formatVersionLine(version: string): string {
  return `Cortex ${version}`;
}

/**
 * `mcp_<server>__<tool>` and `mcp__<server>__<tool>` -> server name.
 * `mcp_tool_search` has no server and is ignored.
 */
export function extractMcpServerNames(entries: ChatEntry[]): string[] {
  const names = new Set<string>();
  const add = (call: ToolCall | undefined) => {
    if (!call) return;
    const match = /^mcp(?:__|_)(.+?)__/.exec(call.function.name);
    if (match?.[1]) names.add(match[1]);
  };
  for (const entry of entries) {
    for (const call of entry.toolCalls ?? []) add(call);
    add(entry.toolCall);
  }
  return [...names].sort((a, b) => a.localeCompare(b));
}

const SECTION_LIMIT = 6;

/** A header with the count, then one line per name; empty means hide it. */
function usageSection(header: string, values: string[]): SessionInfoLine[] {
  if (values.length === 0) return [];
  const lines: SessionInfoLine[] = [{ label: header, value: `${values.length}` }];
  for (const name of values.slice(0, SECTION_LIMIT)) {
    lines.push({ label: "", value: `· ${name}` });
  }
  if (values.length > SECTION_LIMIT) {
    lines.push({ label: "", value: `· +${values.length - SECTION_LIMIT} more` });
  }
  return lines;
}

export function buildSessionInfo(input: SessionInfoInput, home = ""): SessionInfoModel {
  const context: SessionInfoLine[] = input.context
    ? [
        { label: "Context", value: `${formatFullTokenCount(input.context.usedTokens)} tokens` },
        { label: "", value: formatPercentUsed(input.context.ratioUsed) },
        { label: "", value: `${formatCost(input.cost?.costMicros ?? 0)} spent` },
      ]
    : [{ label: "Context", value: "unavailable" }];

  // Hide the section when there is nothing to run: "enabled · no servers"
  // was noise in every session.
  const lsp: SessionInfoLine[] =
    enabledLspServerCount(input.lsp) > 0 ? [{ label: "LSP", value: describeLsp(input.lsp) }] : [];
  const skills = usageSection("Skills", input.skills ?? []);
  const mcp = usageSection("MCP", input.mcp ?? []);

  const footer: SessionInfoLine[] = [
    {
      label: "",
      value: input.branch ? `${formatCwd(input.cwd, home)} : ${input.branch}` : formatCwd(input.cwd, home),
    },
    { label: "", value: formatVersionLine(input.version) },
  ];

  return { title: input.title || "Session", context, lsp, skills, mcp, footer };
}
