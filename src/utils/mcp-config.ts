/**
 * MCP config shape and the shared-file/project-file parsing layer. Pure
 * fs + types: the load/save orchestration (trust gating, legacy seeding,
 * shared store) stays in settings.ts so this module has no settings import
 * and the layering stays acyclic.
 */
import fs from "fs";

export type McpRemoteTransport = "http" | "sse";

export interface McpServerConfig {
  id: string;
  label: string;
  enabled: boolean;
  transport: McpRemoteTransport | "stdio";
  url?: string;
  headers?: Record<string, string>;
  command?: string;
  args?: string[];
  env?: Record<string, string>;
  cwd?: string;
}

export function mcpConfigFromEntry(
  id: string,
  entry: Record<string, unknown>,
  meta: { label?: string; enabled?: boolean } | undefined,
): McpServerConfig {
  const transport = entry.type === "sse" ? "sse" : typeof entry.url === "string" ? "http" : "stdio";
  // The entry's standard `disabled` flag is the only on/off switch both apps
  // write. Desktop keeps the cortex metadata block as it finds it, so its
  // `enabled` can be stale and is not read.
  const enabled = entry.enabled !== false && entry.disabled !== true;
  return {
    id,
    label: meta?.label ?? id,
    enabled,
    transport,
    ...(typeof entry.url === "string" ? { url: entry.url } : {}),
    ...(entry.headers && typeof entry.headers === "object" ? { headers: entry.headers as Record<string, string> } : {}),
    ...(typeof entry.command === "string" ? { command: entry.command } : {}),
    ...(Array.isArray(entry.args) ? { args: entry.args as string[] } : {}),
    ...(entry.env && typeof entry.env === "object" ? { env: entry.env as Record<string, string> } : {}),
    ...(typeof entry.cwd === "string" ? { cwd: entry.cwd } : {}),
  };
}

export function mcpEntryFromConfig(config: McpServerConfig): Record<string, unknown> {
  const disabled = config.enabled ? {} : { disabled: true };
  if (config.transport === "stdio") {
    return {
      command: config.command,
      ...(config.args?.length ? { args: config.args } : {}),
      ...(config.env && Object.keys(config.env).length ? { env: config.env } : {}),
      ...(config.cwd ? { cwd: config.cwd } : {}),
      ...disabled,
    };
  }
  return {
    url: config.url,
    type: config.transport,
    ...(config.headers && Object.keys(config.headers).length ? { headers: config.headers } : {}),
    ...disabled,
  };
}

export function readMcpFile(file: string): Record<string, Record<string, unknown>> {
  try {
    if (!fs.existsSync(file)) return {};
    const parsed = JSON.parse(fs.readFileSync(file, "utf-8")) as { mcpServers?: unknown };
    const servers = parsed?.mcpServers;
    return servers && typeof servers === "object" ? (servers as Record<string, Record<string, unknown>>) : {};
  } catch {
    return {};
  }
}
