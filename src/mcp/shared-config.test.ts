import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { approveProjectMcpServers } from "../utils/mcp-trust";
import type { McpServerConfig } from "../utils/settings";

let home = "";
let sharedHome = "";
let project = "";
let previousCwd = "";

async function loadSettings() {
  vi.resetModules();
  vi.stubEnv("HOME", home);
  vi.stubEnv("USERPROFILE", home);
  vi.stubEnv("CORTEX_HOME", sharedHome);
  vi.stubEnv("CORTEX_DISABLE_KEYRING", "1");
  return import("../utils/settings");
}

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-mcp-home-"));
  sharedHome = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-mcp-shared-"));
  project = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-mcp-project-"));
  previousCwd = process.cwd();
  process.chdir(project);
});

afterEach(() => {
  process.chdir(previousCwd);
  vi.unstubAllEnvs();
  vi.resetModules();
  for (const dir of [home, sharedHome, project]) fs.rmSync(dir, { recursive: true, force: true });
});

function legacyPath(): string {
  return path.join(home, ".cortex", "cli", "user-settings.json");
}

const github: McpServerConfig = {
  id: "github",
  label: "GitHub",
  enabled: true,
  transport: "stdio",
  command: "npx",
  args: ["-y", "@modelcontextprotocol/server-github"],
  env: { GITHUB_TOKEN: "secret" },
};

describe("shared MCP store", () => {
  it("migrates the CLI array into ~/.cortex/mcp.json in the Desktop format", async () => {
    fs.mkdirSync(path.dirname(legacyPath()), { recursive: true });
    fs.writeFileSync(legacyPath(), JSON.stringify({ mcp: { servers: [github] } }));

    const settings = await loadSettings();
    expect(settings.loadMcpServers()).toMatchObject([{ id: "github", enabled: true, command: "npx" }]);

    const shared = JSON.parse(fs.readFileSync(path.join(sharedHome, "mcp.json"), "utf-8"));
    expect(shared.mcpServers.github).toMatchObject({
      command: "npx",
      args: ["-y", "@modelcontextprotocol/server-github"],
    });
    expect(shared.cortex.servers.github).toEqual({ label: "GitHub", enabled: true });
  });

  it("round-trips stdio and HTTP servers", async () => {
    const settings = await loadSettings();
    const http: McpServerConfig = {
      id: "remote",
      label: "Remote",
      enabled: false,
      transport: "sse",
      url: "https://example.test/sse",
      headers: { Authorization: "Bearer x" },
    };
    settings.saveMcpServers([github, http]);

    const loaded = settings.loadMcpServers();
    expect(loaded.find((s) => s.id === "github")).toMatchObject({ transport: "stdio", enabled: true });
    expect(loaded.find((s) => s.id === "remote")).toMatchObject({
      transport: "sse",
      enabled: false,
      url: "https://example.test/sse",
      headers: { Authorization: "Bearer x" },
    });
  });

  it("lets a project file override a user server by id", async () => {
    const settings = await loadSettings();
    settings.saveMcpServers([github]);

    fs.mkdirSync(path.join(project, ".cortex"), { recursive: true });
    fs.writeFileSync(
      path.join(project, ".cortex", "mcp.json"),
      JSON.stringify({ mcpServers: { github: { command: "project-command" } } }),
    );
    // Project servers now need an explicit workspace approval before they
    // load; the override-by-id semantics below are unchanged once approved.
    approveProjectMcpServers(settings.loadUnapprovedProjectMcpServers());

    const loaded = settings.loadMcpServers().find((s) => s.id === "github");
    expect(loaded?.command).toBe("project-command");
  });

  it("reads a Claude .mcp.json without touching the user store", async () => {
    const settings = await loadSettings();
    fs.writeFileSync(
      path.join(project, ".mcp.json"),
      JSON.stringify({ mcpServers: { claude: { command: "claude-mcp" } } }),
    );
    approveProjectMcpServers(settings.loadUnapprovedProjectMcpServers());
    expect(settings.loadMcpServers().find((s) => s.id === "claude")?.command).toBe("claude-mcp");
  });
});

it("syncs the disabled state in the standard entry field Desktop reads", async () => {
  const settings = await loadSettings();
  settings.saveMcpServers([{ ...github, enabled: false }]);

  const shared = JSON.parse(fs.readFileSync(path.join(sharedHome, "mcp.json"), "utf-8"));
  expect(shared.mcpServers.github.disabled).toBe(true);
  expect(settings.loadMcpServers().find((s) => s.id === "github")?.enabled).toBe(false);
});

it("reads a Desktop-written disabled server", async () => {
  const settings = await loadSettings();
  fs.writeFileSync(
    path.join(sharedHome, "mcp.json"),
    JSON.stringify({ mcpServers: { off: { command: "off-mcp", disabled: true } } }),
  );
  expect(settings.loadMcpServers().find((s) => s.id === "off")?.enabled).toBe(false);
});
