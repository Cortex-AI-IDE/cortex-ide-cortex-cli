import { createMCPClient } from "@ai-sdk/mcp";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import type { ToolSet } from "ai";
import type { McpServerConfig } from "../utils/settings";
import { browserLaunchArgs } from "./ai-browser";

export function mcpToolPrefix(server: Pick<McpServerConfig, "id">): string {
  return `mcp_${server.id.replace(/[^a-zA-Z0-9_-]/g, "_")}`;
}

function toTransport(server: McpServerConfig) {
  if (server.transport === "stdio") {
    // In own-Chrome mode chrome-devtools starts with --autoConnect so it drives
    // the Chrome the user is signed in to, not an empty automated profile.
    const args = [...(server.args ?? []), ...browserLaunchArgs(server)];
    return new StdioClientTransport({
      command: server.command ?? "",
      args,
      env: server.env,
      cwd: server.cwd,
      stderr: "pipe",
    });
  }

  return {
    type: server.transport,
    url: server.url ?? "",
    headers: server.headers,
  } as const;
}

/** Open one MCP connection; McpPool keeps it for the session. */
export async function connectMcpServer(server: McpServerConfig): Promise<{
  tools(): Promise<ToolSet>;
  close(): Promise<void>;
}> {
  const client = await createMCPClient({
    transport: toTransport(server),
    name: `cortex-cli-${server.id}`,
    version: "1.0.0",
  });
  return { tools: () => client.tools() as Promise<ToolSet>, close: () => client.close() };
}
