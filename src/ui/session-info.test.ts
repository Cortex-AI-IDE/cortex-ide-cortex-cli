import { describe, expect, it } from "vitest";
import type { NormalizedLspSettings } from "../lsp/types";
import type { ChatEntry, ToolCall } from "../types/index";
import {
  buildSessionInfo,
  describeLsp,
  extractMcpServerNames,
  formatCost,
  formatCwd,
  formatFullTokenCount,
  formatPercentUsed,
  formatVersionLine,
} from "./session-info";

const lspOff: NormalizedLspSettings = {
  enabled: false,
  tool: true,
  autoInstall: false,
  startupTimeoutMs: 30_000,
  diagnosticsDebounceMs: 200,
  builtins: {},
  servers: [],
};

const lspOn: NormalizedLspSettings = {
  ...lspOff,
  enabled: true,
  builtins: { typescript: {}, pyright: { enabled: false } },
  servers: [{ id: "custom", command: "x", extensions: [".x"] }],
};

describe("formatFullTokenCount", () => {
  it("uses thousands separators and clamps negatives", () => {
    expect(formatFullTokenCount(10_200)).toBe("10,200");
    expect(formatFullTokenCount(1_000_000)).toBe("1,000,000");
    expect(formatFullTokenCount(-5)).toBe("0");
  });
});

describe("formatCost", () => {
  it("converts micros to dollars with two decimals", () => {
    expect(formatCost(0)).toBe("$0.00");
    expect(formatCost(1_250_000)).toBe("$1.25");
    expect(formatCost(123_456)).toBe("$0.12");
  });
});

describe("formatPercentUsed", () => {
  it("rounds and clamps to 0-100", () => {
    expect(formatPercentUsed(0.01)).toBe("1% used");
    expect(formatPercentUsed(1.5)).toBe("100% used");
    expect(formatPercentUsed(-1)).toBe("0% used");
  });
});

describe("describeLsp", () => {
  it("reports disabled when settings are missing or off", () => {
    expect(describeLsp(null)).toBe("disabled");
    expect(describeLsp(lspOff)).toBe("disabled");
  });

  it("counts enabled built-ins and custom servers", () => {
    expect(describeLsp(lspOn)).toBe("enabled · 2 servers");
    expect(describeLsp({ ...lspOn, builtins: {}, servers: [] })).toBe("enabled · no servers");
    expect(describeLsp({ ...lspOn, builtins: { typescript: {} } })).toBe("enabled · 2 servers");
  });
});

describe("formatCwd", () => {
  it("shortens the home prefix", () => {
    expect(formatCwd("/home/hakeem", "/home/hakeem")).toBe("~");
    expect(formatCwd("/home/hakeem/proj", "/home/hakeem")).toBe("~/proj");
    expect(formatCwd("/mnt/work", "/home/hakeem")).toBe("/mnt/work");
  });
});

describe("formatVersionLine", () => {
  it("prefixes the product name", () => {
    expect(formatVersionLine("1.1.26")).toBe("Cortex 1.1.26");
  });
});

describe("buildSessionInfo", () => {
  it("assembles context, LSP and footer lines", () => {
    const model = buildSessionInfo(
      {
        title: "Greeting",
        context: {
          contextWindow: 1_000_000,
          usedTokens: 10_200,
          remainingTokens: 989_800,
          ratioUsed: 0.0102,
          ratioRemaining: 0.9898,
          cacheHitRatio: null,
        },
        cost: { costMicros: 0 },
        lsp: lspOff,
        cwd: "/home/hakeem/proj",
        branch: "main",
        version: "1.1.26",
      },
      "/home/hakeem",
    );

    expect(model.title).toBe("Greeting");
    expect(model.context.map((l) => l.value)).toEqual(["10,200 tokens", "1% used", "$0.00 spent"]);
    expect(model.lsp).toEqual([]);
    expect(model.footer.map((l) => l.value)).toEqual(["~/proj : main", "Cortex 1.1.26"]);
  });

  it("falls back when context stats are unavailable", () => {
    const model = buildSessionInfo({
      title: "",
      context: null,
      cost: null,
      lsp: null,
      cwd: "/x",
      branch: null,
      version: "1.1.26",
    });
    expect(model.title).toBe("Session");
    expect(model.context[0]?.value).toBe("unavailable");
    expect(model.footer[0]?.value).toBe("/x");
  });
});

describe("extractMcpServerNames", () => {
  const call = (name: string): ToolCall => ({
    id: name,
    type: "function",
    function: { name, arguments: "{}" },
  });

  it("lists the servers of MCP tool names, once each, in order", () => {
    const entries = [
      { type: "tool_call", content: "", timestamp: new Date(), toolCalls: [call("mcp_github__list_issues")] },
      { type: "tool_result", content: "", timestamp: new Date(), toolCall: call("mcp__context7__query_docs") },
      { type: "tool_call", content: "", timestamp: new Date(), toolCalls: [call("mcp_github__create_issue")] },
      { type: "tool_call", content: "", timestamp: new Date(), toolCalls: [call("mcp_tool_search")] },
      { type: "tool_call", content: "", timestamp: new Date(), toolCalls: [call("bash")] },
    ] as ChatEntry[];

    expect(extractMcpServerNames(entries)).toEqual(["context7", "github"]);
  });

  it("returns nothing for an empty or non-MCP session", () => {
    expect(extractMcpServerNames([])).toEqual([]);
    expect(
      extractMcpServerNames([
        { type: "tool_call", content: "", timestamp: new Date(), toolCalls: [call("read_file")] },
      ] as ChatEntry[]),
    ).toEqual([]);
  });
});

describe("session usage sections", () => {
  const base = {
    title: "Session",
    context: null,
    cost: null,
    lsp: lspOn,
    cwd: "/tmp/project",
    branch: "main",
    version: "1.1.28",
  };

  it("hides skills and MCP when the session is using none", () => {
    const model = buildSessionInfo(base);
    expect(model.skills).toEqual([]);
    expect(model.mcp).toEqual([]);
  });

  it("shows each active skill and each used MCP server", () => {
    const model = buildSessionInfo({ ...base, skills: ["tdd", "code-review"], mcp: ["github"] });
    expect(model.skills).toEqual([
      { label: "Skills", value: "2" },
      { label: "", value: "· tdd" },
      { label: "", value: "· code-review" },
    ]);
    expect(model.mcp).toEqual([
      { label: "MCP", value: "1" },
      { label: "", value: "· github" },
    ]);
  });
});
