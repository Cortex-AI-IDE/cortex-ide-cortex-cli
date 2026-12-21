/**
 * Approval store for repo-committed MCP server definitions.
 *
 * Project files (`.cortex/mcp.json`, `.mcp.json`, `.cursor/mcp.json`) are
 * untrusted input: their servers spawn on the host, so each one needs an
 * explicit per-workspace approval before Cortex connects it. Approvals are
 * fingerprinted over the connection details — a changed command, URL, env,
 * or args asks again instead of riding an old approval.
 */
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { McpServerConfig } from "./settings";
import { getWorkspaceTrustKey } from "./workspace-trust";

export const MCP_TRUST_FILENAME = "mcp-trust.json";

interface McpApprovalEntry {
  fingerprint: string;
  approvedAt: string;
}

interface McpTrustStore {
  version: 1;
  workspaces: Record<string, Record<string, McpApprovalEntry>>;
}

/**
 * Stable hash of everything that decides what a server connection does.
 * id/label/enabled are presentation, not execution, so they are excluded.
 */
export function mcpServerFingerprint(server: McpServerConfig): string {
  const material = JSON.stringify({
    transport: server.transport,
    url: server.url ?? null,
    headers: server.headers ?? null,
    command: server.command ?? null,
    args: server.args ?? null,
    env: server.env ?? null,
    cwd: server.cwd ?? null,
  });
  return createHash("sha256").update(material).digest("hex");
}

export function getMcpTrustPath(homeDir = os.homedir()): string {
  return path.join(homeDir, ".cortex/cli", MCP_TRUST_FILENAME);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function loadMcpTrustStore(trustPath = getMcpTrustPath()): McpTrustStore {
  try {
    if (!fs.existsSync(trustPath)) return { version: 1, workspaces: {} };
    const parsed = JSON.parse(fs.readFileSync(trustPath, "utf-8")) as unknown;
    const rawWorkspaces = isRecord(parsed) && isRecord(parsed.workspaces) ? parsed.workspaces : {};
    const workspaces: McpTrustStore["workspaces"] = {};
    for (const [workspace, servers] of Object.entries(rawWorkspaces)) {
      if (!isRecord(servers)) continue;
      const entries: Record<string, McpApprovalEntry> = {};
      for (const [id, entry] of Object.entries(servers)) {
        if (isRecord(entry) && typeof entry.fingerprint === "string") {
          entries[id] = {
            fingerprint: entry.fingerprint,
            approvedAt: typeof entry.approvedAt === "string" ? entry.approvedAt : "",
          };
        }
      }
      workspaces[workspace] = entries;
    }
    return { version: 1, workspaces };
  } catch {
    return { version: 1, workspaces: {} };
  }
}

export function isProjectMcpServerApproved(
  server: McpServerConfig,
  cwd = process.cwd(),
  trustPath = getMcpTrustPath(),
): boolean {
  const store = loadMcpTrustStore(trustPath);
  const entry = store.workspaces[getWorkspaceTrustKey(cwd)]?.[server.id];
  return entry?.fingerprint === mcpServerFingerprint(server);
}

export function approveProjectMcpServers(
  servers: McpServerConfig[],
  cwd = process.cwd(),
  trustPath = getMcpTrustPath(),
): void {
  const store = loadMcpTrustStore(trustPath);
  const key = getWorkspaceTrustKey(cwd);
  const entries = { ...(store.workspaces[key] ?? {}) };
  for (const server of servers) {
    entries[server.id] = {
      fingerprint: mcpServerFingerprint(server),
      approvedAt: new Date().toISOString(),
    };
  }
  store.workspaces[key] = entries;
  fs.mkdirSync(path.dirname(trustPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(trustPath, JSON.stringify(store, null, 2), { mode: 0o600 });
}
