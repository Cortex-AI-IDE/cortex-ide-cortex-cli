import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ModelMessage } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("ai", async () => {
  const actual = await vi.importActual<typeof import("ai")>("ai");
  return { ...actual, streamText: vi.fn() };
});

vi.mock("../providers/endpoints", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../providers/endpoints")>();
  return { ...actual, detectEndpoint: vi.fn(async () => {}) };
});

/**
 * A turn whose first step ran tools and whose second step died used to
 * persist only the partial assistant text — the next turn had no record the
 * edits/commands already happened and could redo them.
 */
describe("failed turn keeps its tool history", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-failed-turn-"));
    vi.stubEnv("HOME", tmp);
    vi.stubEnv("USERPROFILE", tmp);
    vi.stubEnv("CORTEX_HOME", tmp);
    vi.stubEnv("CORTEX_DISABLE_KEYRING", "1");
    vi.resetModules();
    vi.doMock("os", async () => {
      const actual = await vi.importActual<typeof import("os")>("os");
      return { ...actual, homedir: () => tmp };
    });
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    vi.doUnmock("os");
    vi.resetModules();
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it("persists the tool-call/tool-result pair when a later step fails", async () => {
    const { streamText } = await import("ai");
    const { Agent } = await import("./agent");

    vi.mocked(streamText).mockImplementation((() => {
      const fullStream = (async function* () {
        yield { type: "tool-call", toolCallId: "call_1", toolName: "bash", input: { command: "echo hi" } };
        yield {
          type: "tool-result",
          toolCallId: "call_1",
          toolName: "bash",
          output: { success: true, output: "hi" },
        };
        yield { type: "finish-step" };
        yield { type: "error", error: new Error("400 invalid request") };
      })();
      return { fullStream, response: Promise.reject(new Error("400 invalid request")) };
    }) as never);

    const agent = new Agent("test-key", undefined, "gpt-5.2", undefined, {
      persistSession: false,
      provider: "openai",
    });
    for await (const _chunk of agent.processMessage("do something")) {
      // drain the stream
    }

    const messages = (agent as unknown as { messages: ModelMessage[] }).messages;
    const toolCallMsg = messages.find(
      (m) => m.role === "assistant" && Array.isArray(m.content) && m.content.some((p) => p.type === "tool-call"),
    );
    const toolResultMsg = messages.find((m) => m.role === "tool");
    expect(toolCallMsg).toBeDefined();
    expect(toolResultMsg).toBeDefined();
  }, 20_000);
});
