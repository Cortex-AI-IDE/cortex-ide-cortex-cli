import { describe, expect, it } from "vitest";
import type { NormalizedLspSettings } from "../lsp/types";
import {
  buildSessionInfo,
  describeLsp,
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
    expect(describeLsp(null)).toBe("LSPs are disabled");
    expect(describeLsp(lspOff)).toBe("LSPs are disabled");
  });

  it("counts enabled built-ins and custom servers", () => {
    expect(describeLsp(lspOn)).toBe("LSP enabled · 2 servers");
    expect(describeLsp({ ...lspOn, builtins: {}, servers: [] })).toBe("LSP enabled · no servers");
    expect(describeLsp({ ...lspOn, builtins: { typescript: {} } })).toBe("LSP enabled · 2 servers");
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
    expect(model.lsp[0]?.value).toBe("LSPs are disabled");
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
