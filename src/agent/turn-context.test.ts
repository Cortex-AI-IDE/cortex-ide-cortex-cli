import type { ModelMessage } from "ai";
import { describe, expect, it } from "vitest";
import { formatSkillSuggestions } from "../utils/skills";
import {
  promptCacheRead,
  resumeTodoReminder,
  stepsSinceTodoWrite,
  todoReminder,
  withAnthropicCacheHints,
  withTurnContext,
} from "./turn-context";

const make = (name: string, description = "desc") => ({
  name,
  description,
  skillMdPath: `/x/${name}/SKILL.md`,
  rootDir: `/x/${name}`,
  scope: "bundled" as const,
});

describe("formatSkillSuggestions", () => {
  const many = [
    ...Array.from({ length: 50 }, (_, i) => make(`filler-${i}`, "unrelated thing")),
    make("tailwind-layout", "tailwind css layout helper"),
  ];

  it("names the skills that fit this request when the library is past the describe limit", () => {
    const text = formatSkillSuggestions(many, [], "fix the tailwind layout") ?? "";
    expect(text).toContain("<name>tailwind-layout</name>");
    expect(text).toContain("tailwind css layout helper");
  });

  it("is empty for a small library (the system prompt already describes every skill) or no request", () => {
    expect(formatSkillSuggestions([make("a")], [], "anything")).toBeNull();
    expect(formatSkillSuggestions(many, [], "")).toBeNull();
  });

  it("leaves out switched-on skills", () => {
    const text = formatSkillSuggestions(many, ["tailwind-layout"], "fix the tailwind layout") ?? "";
    expect(text).not.toContain("<name>tailwind-layout</name>");
  });
});

describe("withTurnContext", () => {
  it("adds the context to the latest user message of the request only", () => {
    const history: ModelMessage[] = [
      { role: "user", content: "first" },
      { role: "assistant", content: "ok" },
      { role: "user", content: "second" },
    ];
    const sent = withTurnContext(history, "CTX");
    expect(sent[2]).toEqual({ role: "user", content: "second\n\nCTX" });
    expect(sent[0]).toBe(history[0]);
    // The stored history is untouched, so the next turn's prefix is unchanged.
    expect(history[2]).toEqual({ role: "user", content: "second" });
  });

  it("appends a text part when the user message has parts (images)", () => {
    const history = [
      {
        role: "user",
        content: [
          { type: "image", image: "data" },
          { type: "text", text: "look" },
        ],
      },
    ] as ModelMessage[];
    const sent = withTurnContext(history, "CTX");
    expect(sent[0]?.content).toEqual([
      { type: "image", image: "data" },
      { type: "text", text: "look" },
      { type: "text", text: "CTX" },
    ]);
  });

  it("targets the latest user message even when tool steps follow it", () => {
    const history = [
      { role: "user", content: "do it" },
      { role: "assistant", content: [{ type: "tool-call", toolCallId: "1", toolName: "bash", input: {} }] },
      { role: "tool", content: [] },
    ] as unknown as ModelMessage[];
    expect(withTurnContext(history, "CTX")[0]).toEqual({ role: "user", content: "do it\n\nCTX" });
  });

  it("returns the same array when there is no context", () => {
    const history: ModelMessage[] = [{ role: "user", content: "x" }];
    expect(withTurnContext(history, "")).toBe(history);
  });
});

describe("withAnthropicCacheHints", () => {
  const EPHEMERAL = { anthropic: { cacheControl: { type: "ephemeral" } } };

  it("marks the system prompt, the last tool and the latest message: three breakpoints", () => {
    const messages: ModelMessage[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
      { role: "user", content: "c" },
    ];
    const tools = { one: { description: "1" }, two: { description: "2" } } as never;
    const out = withAnthropicCacheHints("SYS", messages, tools);
    expect(out.messages[0]).toEqual({ role: "system", content: "SYS", providerOptions: EPHEMERAL });
    expect(out.messages.slice(1, 3)).toEqual(messages.slice(0, 2));
    expect(out.messages[3]).toEqual({ role: "user", content: "c", providerOptions: EPHEMERAL });
    expect((out.tools as Record<string, { providerOptions?: unknown }>).two?.providerOptions).toEqual(EPHEMERAL);
    expect((out.tools as Record<string, { providerOptions?: unknown }>).one?.providerOptions).toBeUndefined();
    // Inputs are not mutated.
    expect(messages[2]).toEqual({ role: "user", content: "c" });
  });

  it("copes with no tools", () => {
    const out = withAnthropicCacheHints("SYS", [{ role: "user", content: "x" }], {});
    expect(out.tools).toEqual({});
  });
});

describe("promptCacheRead", () => {
  it("reads cached input tokens from the AI SDK usage, new and old field names", () => {
    expect(promptCacheRead({ inputTokens: 1000, inputTokenDetails: { cacheReadTokens: 800 } })).toEqual({
      inputTokens: 1000,
      cachedTokens: 800,
    });
    expect(promptCacheRead({ inputTokens: 1000, cachedInputTokens: 250 })).toEqual({
      inputTokens: 1000,
      cachedTokens: 250,
    });
  });

  it("is null when the provider does not report caching, so the footer shows nothing rather than 0%", () => {
    expect(promptCacheRead({ inputTokens: 500 })).toBeNull();
    expect(promptCacheRead({ inputTokens: 500, inputTokenDetails: { cacheReadTokens: 0 } })).toEqual({
      inputTokens: 500,
      cachedTokens: 0,
    });
    expect(promptCacheRead({})).toBeNull();
    expect(promptCacheRead(undefined)).toBeNull();
  });
});

describe("todoReminder", () => {
  const todos = [
    { id: "1", content: "Read the code", status: "completed" as const },
    { id: "2", content: "Fix the bug", status: "in_progress" as const },
    { id: "3", content: "Run the tests", status: "pending" as const },
  ];

  it("reminds after several steps without an update, naming progress and the current item", () => {
    const text = todoReminder(todos, 3);
    expect(text).toContain("1/3 done");
    expect(text).toContain("Fix the bug");
    expect(text).toContain("todo_write");
  });

  it("stays quiet right after an update, when nothing is left, or with no list", () => {
    expect(todoReminder(todos, 2)).toBe("");
    expect(todoReminder(todos, 4)).toBe("");
    expect(todoReminder(todos, 6)).toContain("1/3 done");
    expect(
      todoReminder(
        todos.map((t) => ({ ...t, status: "completed" as const })),
        10,
      ),
    ).toBe("");
    expect(todoReminder([], 10)).toBe("");
  });

  it("points at the next pending item when nothing is in progress", () => {
    const text = todoReminder(
      todos.map((t) => (t.status === "in_progress" ? { ...t, status: "pending" as const } : t)),
      6,
    );
    expect(text).toContain("Nothing is marked in_progress");
    expect(text).toContain("Fix the bug");
  });
});

describe("stepsSinceTodoWrite", () => {
  const step = (...names: string[]) => ({ toolCalls: names.map((toolName) => ({ toolName })) });
  it("counts steps after the latest todo_write call", () => {
    expect(stepsSinceTodoWrite([step("todo_write"), step("bash"), step("read_file")])).toBe(2);
    expect(stepsSinceTodoWrite([step("bash", "todo_write")])).toBe(0);
  });
  it("counts every step when this turn has not called it", () => {
    expect(stepsSinceTodoWrite([step("bash"), step("grep"), step()])).toBe(3);
  });
});

describe("resumeTodoReminder", () => {
  it("is empty when the list is finished or absent", () => {
    expect(resumeTodoReminder([])).toBe("");
    expect(resumeTodoReminder([{ content: "done", status: "completed" }])).toBe("");
  });

  it("names the remaining items and tells the model to continue", () => {
    const reminder = resumeTodoReminder([
      { content: "Read the code", status: "completed" },
      { content: "Fix the bug", status: "in_progress" },
      { content: "Run the tests", status: "pending" },
    ]);
    expect(reminder).toContain("Fix the bug");
    expect(reminder).toContain("Run the tests");
    expect(reminder).not.toContain("Read the code");
    expect(reminder).toContain("instead of starting over");
  });
});
