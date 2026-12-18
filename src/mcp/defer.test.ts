import type { ToolSet } from "ai";
import { describe, expect, it } from "vitest";
import {
  estimateMcpTokens,
  formatMcpPromptSection,
  MCP_EAGER_CEILING_TOKENS,
  MCP_EAGER_FLOOR_TOKENS,
  mentionedMcpTools,
  planMcpTools,
  searchMcpTools,
  shouldDeferMcp,
} from "./defer";

/** Only the fields this module reads; execute() is irrelevant to planning. */
function fakeTools(entries: Array<[string, string]>): ToolSet {
  const tools: Record<string, { description: string }> = {};
  for (const [name, description] of entries) tools[name] = { description };
  return tools as unknown as ToolSet;
}

const github = "mcp__github__list_issues";
const context7 = "mcp__context7__query_docs";
const browser = "mcp__browser__take_screenshot";

function manyTools(count: number, description = ""): ToolSet {
  return fakeTools(Array.from({ length: count }, (_, i) => [`mcp__server__tool_${i}`, description]));
}

describe("estimateMcpTokens", () => {
  it("counts name, description and a schema allowance per tool", () => {
    expect(estimateMcpTokens(fakeTools([["github", "x".repeat(400)]]))).toBeGreaterThan(100);
  });

  it("is zero for an empty set", () => {
    expect(estimateMcpTokens({} as ToolSet)).toBe(0);
  });
});

describe("shouldDeferMcp", () => {
  it("never defers an empty set", () => {
    expect(shouldDeferMcp({} as ToolSet, 128_000)).toBe(false);
  });

  it("does not defer a couple of small servers", () => {
    expect(shouldDeferMcp(fakeTools([[github, "list issues"]]), 128_000)).toBe(false);
  });

  it("defers once the definitions pass the floor", () => {
    const tools = manyTools(100);
    expect(estimateMcpTokens(tools)).toBeGreaterThan(MCP_EAGER_FLOOR_TOKENS);
    expect(shouldDeferMcp(tools, 128_000)).toBe(true);
  });

  it("scales the budget with the window, so a bigger model defers later", () => {
    const tools = manyTools(40);
    expect(shouldDeferMcp(tools, 40_000)).toBe(true);
    expect(shouldDeferMcp(tools, 100_000)).toBe(false);
  });

  it("caps the budget, so a 1M-token model still defers a large catalogue", () => {
    const tools = manyTools(60);
    expect(estimateMcpTokens(tools)).toBeGreaterThan(MCP_EAGER_CEILING_TOKENS);
    expect(shouldDeferMcp(tools, 1_000_000)).toBe(true);
  });

  it("counts a real JSON schema instead of the flat allowance", () => {
    const schema = { type: "object", properties: { selector: { type: "string", description: "x".repeat(4000) } } };
    const tools = { mcp__browser__click: { description: "Click", inputSchema: { jsonSchema: schema } } };
    expect(estimateMcpTokens(tools as unknown as ToolSet)).toBeGreaterThan(1000);
  });
});

describe("mentionedMcpTools", () => {
  const available = new Set([github, context7]);

  it("finds a tool named in full", () => {
    expect([...mentionedMcpTools(`call ${github} please`, available)]).toEqual([github]);
  });

  it("finds tools by server phrase", () => {
    const found = mentionedMcpTools("use the context7 mcp server to look this up", available);
    expect([...found]).toEqual([context7]);
  });

  it("ignores a message that does not mention mcp at all", () => {
    expect(mentionedMcpTools("list my issues", available).size).toBe(0);
  });

  it("ignores a name that is not available", () => {
    expect(mentionedMcpTools("call mcp__nope__thing", available).size).toBe(0);
  });
});

describe("planMcpTools", () => {
  it("sends everything when the budget allows", () => {
    const tools = fakeTools([
      [github, "list issues"],
      [context7, "query docs"],
    ]);
    const plan = planMcpTools({ tools, contextWindow: 128_000, loaded: new Set() });

    expect(plan.deferred).toBe(false);
    expect(Object.keys(plan.tools)).toHaveLength(2);
    expect(plan.names).toHaveLength(2);
  });

  it("sends only loaded tools once over budget, but still lists every name", () => {
    const tools = manyTools(100);
    const loaded = new Set(["mcp__server__tool_0"]);
    const plan = planMcpTools({ tools, contextWindow: 128_000, loaded });

    expect(plan.deferred).toBe(true);
    expect(Object.keys(plan.tools)).toEqual(["mcp__server__tool_0"]);
    expect(plan.names).toHaveLength(100);
  });

  it("adds newly loaded tools at the end, so the tools already sent keep their order", () => {
    const tools = manyTools(100);
    const loaded = new Set(["mcp__server__tool_50"]);
    planMcpTools({ tools, contextWindow: 128_000, loaded });
    loaded.add("mcp__server__tool_3");
    const plan = planMcpTools({ tools, contextWindow: 128_000, loaded });
    expect(Object.keys(plan.tools)).toEqual(["mcp__server__tool_50", "mcp__server__tool_3"]);
  });

  it("sends nothing but the search tool when over budget and nothing is loaded", () => {
    const plan = planMcpTools({ tools: manyTools(100), contextWindow: 128_000, loaded: new Set() });
    expect(plan.deferred).toBe(true);
    expect(Object.keys(plan.tools)).toEqual([]);
  });

  it("loads a tool the user named, even above the budget", () => {
    const tools = manyTools(100);
    tools[github] = { description: "list issues" } as unknown as ToolSet[string];
    const loaded = new Set<string>();
    const plan = planMcpTools({ tools, contextWindow: 128_000, loaded, query: `use ${github}` });

    expect(plan.deferred).toBe(true);
    expect(loaded.has(github)).toBe(true);
    expect(Object.keys(plan.tools)).toContain(github);
  });
});

describe("searchMcpTools", () => {
  const tools = fakeTools([
    [github, "List and create issues in a repository"],
    [context7, "Fetch current library documentation"],
    [browser, "Capture a screenshot of the page"],
  ]);

  it("selects by exact name", () => {
    expect(searchMcpTools(tools, `select:${github}`)[0]?.name).toBe(github);
  });

  it("selects several comma-separated names", () => {
    const hits = searchMcpTools(tools, `select:${github},${browser}`);
    expect(hits.map((hit) => hit.name)).toEqual([github, browser]);
  });

  it("accepts the bare tool name without the server prefix", () => {
    expect(searchMcpTools(tools, "select:take_screenshot")[0]?.name).toBe(browser);
  });

  it("ranks keyword matches, name first", () => {
    expect(searchMcpTools(tools, "screenshot")[0]?.name).toBe(browser);
  });

  it("returns nothing for an empty query", () => {
    expect(searchMcpTools(tools, "  ")).toEqual([]);
  });

  it("caps the result count", () => {
    const many = manyTools(40, "a screenshot tool");
    expect(searchMcpTools(many, "screenshot", 3)).toHaveLength(3);
  });
});

describe("formatMcpPromptSection", () => {
  it("is empty with no tools", () => {
    expect(formatMcpPromptSection([], false)).toBe("");
  });

  it("groups tools by server", () => {
    const text = formatMcpPromptSection([github, context7], false);
    expect(text).toContain("`github` (1 tools): list_issues");
    expect(text).toContain("`context7` (1 tools): query_docs");
  });

  it("tells the model to search first when deferred", () => {
    const text = formatMcpPromptSection([github], true);
    expect(text).toContain("listed by NAME only");
    expect(text).toContain("mcp_tool_search");
    expect(text).toContain("select:mcp_");
  });

  it("says the tools are directly callable when not deferred", () => {
    const text = formatMcpPromptSection([github], false);
    expect(text).toContain("already in your function list");
    expect(text).not.toContain("mcp_tool_search");
  });
});

describe("mentionedMcpTools with the CLI's real tool names", () => {
  // runtime.ts names tools mcp_<server>__<tool>: one underscore after "mcp".
  const real = new Set(["mcp_github__list_issues", "mcp_github__create_issue", "mcp_context7__query_docs"]);

  it("loads every tool of a server named in the phrase", () => {
    const found = mentionedMcpTools("Use the github MCP server for this request.", real);
    expect([...found].sort()).toEqual(["mcp_github__create_issue", "mcp_github__list_issues"]);
  });
});
