import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ToolSet } from "ai";
import { describe, expect, it, vi } from "vitest";
import type { McpServerConfig } from "../utils/settings";
import { McpPool, type PoolConnection } from "./pool";

function server(id: string, extra: Partial<McpServerConfig> = {}): McpServerConfig {
  return { id, label: id.toUpperCase(), enabled: true, transport: "stdio", command: `run-${id}`, ...extra };
}

/** A fake connector that counts connects and closes, with optional failures and delays. */
function fakeConnector(options: { fail?: Set<string>; delayMs?: number; tools?: Record<string, string[]> } = {}) {
  const connects: string[] = [];
  const closes: string[] = [];
  let active = 0;
  let maxActive = 0;
  const connect = vi.fn(async (cfg: McpServerConfig): Promise<PoolConnection> => {
    connects.push(cfg.id);
    active++;
    maxActive = Math.max(maxActive, active);
    if (options.delayMs) await new Promise((r) => setTimeout(r, options.delayMs));
    active--;
    if (options.fail?.has(cfg.id)) throw new Error(`cannot start ${cfg.id}`);
    const names = options.tools?.[cfg.id] ?? ["ping"];
    const tools: ToolSet = {};
    for (const name of names) {
      tools[name] = { description: `${name} of ${cfg.id}`, execute: async () => `${cfg.id}:${name}` } as never;
    }
    return {
      tools: async () => tools,
      close: async () => {
        closes.push(cfg.id);
      },
    };
  });
  return { connect, connects, closes, maxActive: () => maxActive };
}

describe("McpPool", () => {
  it("connects once and reuses the connection on later turns", async () => {
    const fake = fakeConnector();
    const pool = new McpPool(fake.connect);
    const first = await pool.toolSet([server("github")]);
    const second = await pool.toolSet([server("github")]);
    expect(fake.connects).toEqual(["github"]);
    expect(Object.keys(first.tools)).toEqual(["mcp_github__ping"]);
    expect(Object.keys(second.tools)).toEqual(["mcp_github__ping"]);
  });

  it("starts servers at the same time, not one after another", async () => {
    const fake = fakeConnector({ delayMs: 50 });
    const pool = new McpPool(fake.connect);
    const started = Date.now();
    await pool.toolSet([server("a"), server("b"), server("c")]);
    expect(fake.maxActive()).toBe(3);
    expect(Date.now() - started).toBeLessThan(140);
  });

  it("prefixes tools and labels their descriptions, as before", async () => {
    const fake = fakeConnector({ tools: { github: ["list_issues"] } });
    const { tools } = await new McpPool(fake.connect).toolSet([server("github")]);
    expect((tools.mcp_github__list_issues as { description?: string }).description).toBe(
      "[MCP GITHUB] list_issues of github",
    );
  });

  it("reports a server that fails, keeps the others, and retries it next turn", async () => {
    const fail = new Set(["bad"]);
    const fake = fakeConnector({ fail });
    const pool = new McpPool(fake.connect);
    const first = await pool.toolSet([server("good"), server("bad")]);
    expect(Object.keys(first.tools)).toEqual(["mcp_good__ping"]);
    expect(first.errors).toEqual(["BAD: cannot start bad"]);
    fail.clear();
    const second = await pool.toolSet([server("good"), server("bad")]);
    expect(Object.keys(second.tools).sort()).toEqual(["mcp_bad__ping", "mcp_good__ping"]);
    expect(fake.connects.filter((id) => id === "good")).toHaveLength(1);
  });

  it("closes a server that was removed or disabled, and reconnects one whose settings changed", async () => {
    const fake = fakeConnector();
    const pool = new McpPool(fake.connect);
    await pool.toolSet([server("a"), server("b"), server("c")]);
    await pool.toolSet([server("a", { command: "run-a --new" }), server("b", { enabled: false })]);
    expect(fake.closes.sort()).toEqual(["a", "b", "c"]);
    expect(fake.connects.filter((id) => id === "a")).toHaveLength(2);
  });

  it("reconnects when a nested setting (env, headers) or the label changes", async () => {
    const fake = fakeConnector();
    const pool = new McpPool(fake.connect);
    await pool.toolSet([server("a", { env: { TOKEN: "1" } })]);
    await pool.toolSet([server("a", { env: { TOKEN: "2" } })]);
    await pool.toolSet([server("a", { env: { TOKEN: "2" }, label: "Renamed" })]);
    expect(fake.connects).toEqual(["a", "a", "a"]);
  });

  it("reconnects chrome-devtools when the browser mode changes", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-pool-home-"));
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-pool-shared-"));
    const previousHome = process.env.HOME;
    const previousShared = process.env.CORTEX_HOME;
    try {
      process.env.HOME = home;
      process.env.CORTEX_HOME = shared;
      fs.writeFileSync(path.join(shared, "settings.json"), JSON.stringify({ browser: { ai_browser: "separate" } }));

      const fake = fakeConnector();
      const pool = new McpPool(fake.connect);
      const chrome = server("chrome", { command: "npx", args: ["chrome-devtools-mcp@latest"] });
      await pool.toolSet([chrome]);
      await pool.toolSet([chrome]);
      expect(fake.connects).toEqual(["chrome"]);

      // Switching to "own" adds --autoConnect, so the old process must go.
      fs.writeFileSync(path.join(shared, "settings.json"), JSON.stringify({ browser: { ai_browser: "own" } }));
      await pool.toolSet([chrome]);
      expect(fake.connects).toEqual(["chrome", "chrome"]);
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousShared === undefined) delete process.env.CORTEX_HOME;
      else process.env.CORTEX_HOME = previousShared;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(shared, { recursive: true, force: true });
    }
  });

  it("refuses a Playwright call in own-Chrome mode without running it", async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-pool-home-"));
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-pool-shared-"));
    const previousHome = process.env.HOME;
    const previousShared = process.env.CORTEX_HOME;
    try {
      process.env.HOME = home;
      process.env.CORTEX_HOME = shared;
      fs.writeFileSync(path.join(shared, "settings.json"), JSON.stringify({ browser: { ai_browser: "own" } }));

      const fake = fakeConnector();
      const { tools } = await new McpPool(fake.connect).toolSet([
        server("pw", { command: "npx", args: ["@playwright/mcp@latest"] }),
      ]);
      const result = await (tools.mcp_pw__ping as unknown as { execute: (input: unknown) => Promise<unknown> }).execute(
        {},
      );
      expect(String(result)).toContain("SEPARATE automated browser");
      // The fake tool echoes "<id>:<name>" when it actually runs.
      expect(String(result)).not.toBe("pw:ping");
    } finally {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousShared === undefined) delete process.env.CORTEX_HOME;
      else process.env.CORTEX_HOME = previousShared;
      fs.rmSync(home, { recursive: true, force: true });
      fs.rmSync(shared, { recursive: true, force: true });
    }
  });

  it("skips an invalid server with its validation error, without connecting", async () => {
    const fake = fakeConnector();
    const { errors } = await new McpPool(fake.connect).toolSet([server("x", { command: "" })]);
    expect(fake.connects).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/^X: /);
  });

  it("drops a connection whose tool call fails, so the next turn reconnects", async () => {
    const fake = fakeConnector();
    const pool = new McpPool(async (cfg) => {
      const conn = await fake.connect(cfg);
      return {
        ...conn,
        tools: async () => ({
          boom: {
            description: "fails",
            execute: async () => {
              throw new Error("transport closed");
            },
          } as never,
        }),
      };
    });
    const { tools } = await pool.toolSet([server("s")]);
    const execute = (tools.mcp_s__boom as { execute: (...a: unknown[]) => Promise<unknown> }).execute;
    await expect(execute({}, { toolCallId: "1", messages: [] })).rejects.toThrow("transport closed");
    await pool.toolSet([server("s")]);
    expect(fake.connects).toEqual(["s", "s"]);
    expect(fake.closes).toEqual(["s"]);
  });

  it("shares one connect between callers that ask at the same time", async () => {
    const fake = fakeConnector({ delayMs: 20 });
    const pool = new McpPool(fake.connect);
    await Promise.all([pool.toolSet([server("a")]), pool.toolSet([server("a")])]);
    expect(fake.connects).toEqual(["a"]);
  });

  it("closeAll closes every connection", async () => {
    const fake = fakeConnector();
    const pool = new McpPool(fake.connect);
    await pool.toolSet([server("a"), server("b")]);
    await pool.closeAll();
    expect(fake.closes.sort()).toEqual(["a", "b"]);
    await pool.toolSet([server("a")]);
    expect(fake.connects.filter((id) => id === "a")).toHaveLength(2);
  });
});
