import type { NormalizedLspSettings } from "../lsp/types";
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
}

export interface SessionInfoLine {
  label: string;
  value: string;
}

export interface SessionInfoModel {
  title: string;
  context: SessionInfoLine[];
  lsp: SessionInfoLine[];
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
 * "LSPs are disabled" / "LSP enabled · 2 servers" / "LSP enabled".
 * Built-in servers count when they are not explicitly disabled; custom
 * servers count when enabled. This mirrors createRuntimeLspDefinitions.
 */
export function describeLsp(settings: NormalizedLspSettings | null): string {
  if (!settings || !settings.enabled) return "LSPs are disabled";

  const builtins = Object.values(settings.builtins).filter((s) => s && s.enabled !== false).length;
  const custom = (settings.servers ?? []).filter((s) => s.enabled !== false).length;
  const total = builtins + custom;
  if (total === 0) return "LSP enabled · no servers";
  return `LSP enabled · ${total} ${total === 1 ? "server" : "servers"}`;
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

export function buildSessionInfo(input: SessionInfoInput, home = ""): SessionInfoModel {
  const context: SessionInfoLine[] = input.context
    ? [
        { label: "Context", value: `${formatFullTokenCount(input.context.usedTokens)} tokens` },
        { label: "", value: formatPercentUsed(input.context.ratioUsed) },
        { label: "", value: `${formatCost(input.cost?.costMicros ?? 0)} spent` },
      ]
    : [{ label: "Context", value: "unavailable" }];

  const lsp: SessionInfoLine[] = [{ label: "LSP", value: describeLsp(input.lsp) }];

  const footer: SessionInfoLine[] = [
    {
      label: "",
      value: input.branch ? `${formatCwd(input.cwd, home)} : ${input.branch}` : formatCwd(input.cwd, home),
    },
    { label: "", value: formatVersionLine(input.version) },
  ];

  return { title: input.title || "Session", context, lsp, footer };
}
