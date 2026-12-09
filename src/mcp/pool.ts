import type { ToolSet } from "ai";
import type { McpServerConfig } from "../utils/settings";
import { browserLaunchArgs, browserMode, PLAYWRIGHT_BLOCKED_MESSAGE, shouldBlockPlaywright } from "./ai-browser";
import { connectMcpServer, mcpToolPrefix } from "./runtime";
import { validateMcpServerConfig } from "./validate";

/**
 * MCP connections that live for the whole session.
 *
 * Every turn used to start every configured server (an `npx` package is a
 * process launch and a handshake, often seconds), list its tools, and close it
 * again when the turn ended, one server after another. The model could not be
 * called until all of that had finished. The pool connects each server once,
 * all at the same time, keeps it, and reconnects only when its settings change
 * or a call through it fails (Desktop's mcp_manager does the same).
 */

export interface PoolConnection {
  tools(): Promise<ToolSet>;
  close(): Promise<void>;
}

interface Entry {
  key: string;
  server: McpServerConfig;
  connection: PoolConnection;
  tools: ToolSet;
}

export class McpPool {
  private readonly entries = new Map<string, Entry>();
  private readonly pending = new Map<string, Promise<Entry>>();

  constructor(private readonly connect: (server: McpServerConfig) => Promise<PoolConnection> = connectMcpServer) {}

  /** Tools of every enabled server, connecting only the ones not already open. */
  async toolSet(servers: readonly McpServerConfig[]): Promise<{ tools: ToolSet; errors: string[] }> {
    const errors: string[] = [];
    const wanted = new Map<string, McpServerConfig>();
    for (const server of servers) {
      if (!server.enabled) continue;
      const validation = validateMcpServerConfig(server);
      if (!validation.ok) {
        errors.push(`${server.label}: ${validation.error}`);
        continue;
      }
      wanted.set(server.id, server);
    }

    // Close what was removed, disabled or changed before (re)connecting.
    for (const [id, entry] of this.entries) {
      const next = wanted.get(id);
      if (!next || keyOf(next) !== entry.key) this.drop(id);
    }

    const results = await Promise.allSettled([...wanted.values()].map((server) => this.entryFor(server)));
    const tools: ToolSet = {};
    results.forEach((result, i) => {
      const server = [...wanted.values()][i] as McpServerConfig;
      if (result.status === "fulfilled") Object.assign(tools, result.value.tools);
      else
        errors.push(
          `${server.label}: ${result.reason instanceof Error ? result.reason.message : String(result.reason)}`,
        );
    });
    return { tools, errors };
  }

  /** Close every connection (agent cleanup on exit). */
  async closeAll(): Promise<void> {
    const entries = [...this.entries.values()];
    this.entries.clear();
    await Promise.all(entries.map((entry) => entry.connection.close().catch(() => {})));
  }

  private entryFor(server: McpServerConfig): Promise<Entry> {
    const key = keyOf(server);
    const existing = this.entries.get(server.id);
    if (existing && existing.key === key) return Promise.resolve(existing);
    const inFlight = this.pending.get(key);
    if (inFlight) return inFlight;

    const opening = (async () => {
      const connection = await this.connect(server);
      try {
        const entry: Entry = { key, server, connection, tools: this.wrap(server, await connection.tools()) };
        this.entries.set(server.id, entry);
        return entry;
      } catch (error) {
        await connection.close().catch(() => {});
        throw error;
      }
    })().finally(() => this.pending.delete(key));
    this.pending.set(key, opening);
    return opening;
  }

  /** Prefix and label the server's tools, and drop the connection when a call fails. */
  private wrap(server: McpServerConfig, raw: ToolSet): ToolSet {
    const prefix = mcpToolPrefix(server);
    // Own-Chrome mode: a Playwright call would open a second, signed-out
    // browser, so it is refused with an explanation instead of run.
    const blocked = shouldBlockPlaywright(server);
    const tools: ToolSet = {};
    for (const [name, tool] of Object.entries(raw)) {
      const execute = (tool as { execute?: (...args: unknown[]) => Promise<unknown> }).execute;
      tools[`${prefix}__${name}`] = {
        ...tool,
        description: `[MCP ${server.label}] ${tool.description ?? name}`,
        ...(execute
          ? {
              execute: async (...args: unknown[]) => {
                if (blocked) return PLAYWRIGHT_BLOCKED_MESSAGE;
                try {
                  return await execute(...args);
                } catch (error) {
                  // A dead process or socket fails every later call too; start
                  // fresh on the next turn instead of failing forever.
                  this.drop(server.id);
                  throw error;
                }
              },
            }
          : {}),
      } as typeof tool;
    }
    return tools;
  }

  private drop(id: string): void {
    const entry = this.entries.get(id);
    if (!entry) return;
    this.entries.delete(id);
    void entry.connection.close().catch(() => {});
  }
}

/**
 * The settings that identify a connection; any change means reconnect.
 *
 * The browser mode is part of the key: switching own/separate changes the
 * arguments chrome-devtools is started with, so the old process must go.
 */
function keyOf(server: McpServerConfig): string {
  const launch = browserLaunchArgs(server, browserMode());
  return stableStringify(launch.length > 0 ? { ...server, launch } : server);
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  if (value && typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(",")}}`;
  }
  return JSON.stringify(value);
}
