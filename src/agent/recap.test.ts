import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

async function importAgentModuleWithRecapMocks() {
  // Keep the agent's working directory (where MEMORY.md is written) out of this repo.
  vi.spyOn(process, "cwd").mockReturnValue(fs.mkdtempSync(path.join(os.tmpdir(), "cortex-recap-")));
  vi.resetModules();

  const generateRecap = vi.fn(async () => ({
    recap: "Recovered the latest session state.",
    modelId: "grok-4.20-non-reasoning",
    usage: {
      inputTokens: 10,
      outputTokens: 4,
      totalTokens: 14,
    },
  }));

  vi.doMock("../llm/client", async () => {
    const actual = await vi.importActual<typeof import("../llm/client")>("../llm/client");
    return {
      ...actual,
      generateRecap,
    };
  });

  vi.doMock("../storage/index", () => ({
    appendCompaction: vi.fn(),
    appendMessages: vi.fn(() => []),
    appendSystemMessage: vi.fn(() => 0),
    buildChatEntries: vi.fn(() => [
      {
        type: "user",
        content: "Summarize this session.",
        timestamp: new Date("2026-04-22T15:00:00.000Z"),
      },
    ]),
    getNextMessageSequence: vi.fn(() => 0),
    getSessionTotalTokens: vi.fn(() => 0),
    loadTranscript: vi.fn(() => []),
    loadTranscriptState: vi.fn(() => ({ messages: [], seqs: [] })),
    recordUsageEvent: vi.fn(),
    SessionStore: class {
      getWorkspace() {
        return null;
      }
      openSession() {
        return null;
      }
      createSession() {
        return null;
      }
      setModel() {}
      getRequiredSession() {
        return null;
      }
      setMode() {}
      touchSession() {}
    },
  }));

  const mod = await import("./agent");
  return {
    ...mod,
    mocks: {
      generateRecap,
    },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock("../llm/client");
  vi.doUnmock("../storage/index");
});

describe("Agent session recap", () => {
  it("does not throw when persisting a generated recap fails", async () => {
    const { Agent, mocks } = await importAgentModuleWithRecapMocks();
    const agent = new Agent(undefined, undefined, undefined, undefined, {
      persistSession: false,
    });
    const session = {
      id: "session-1",
      workspaceId: "workspace-1",
      title: null,
      recap: null,
      model: "grok-4.3",
      mode: "agent",
      cwdAtStart: process.cwd(),
      cwdLast: process.cwd(),
      status: "active",
      createdAt: new Date("2026-04-22T15:00:00.000Z"),
      updatedAt: new Date("2026-04-22T15:00:00.000Z"),
    };
    const sessionStore = {
      setRecap: vi.fn(() => {
        throw new Error("database is unavailable");
      }),
      getRequiredSession: vi.fn(() => session),
    };

    Object.assign(agent as object, {
      provider: {},
      session,
      sessionStore,
    });

    await expect(
      (
        agent as unknown as {
          refreshSessionRecap: (signal?: AbortSignal) => Promise<void>;
        }
      ).refreshSessionRecap(),
    ).resolves.toBeUndefined();

    expect(mocks.generateRecap).toHaveBeenCalled();
    expect(sessionStore.setRecap).toHaveBeenCalled();
  });

  it("skips recap generation when recaps are disabled", async () => {
    const { Agent, mocks } = await importAgentModuleWithRecapMocks();
    const agent = new Agent(undefined, undefined, undefined, undefined, {
      persistSession: false,
    });
    const session = {
      id: "session-1",
      workspaceId: "workspace-1",
      title: null,
      recap: null,
      model: "grok-4.3",
      mode: "agent",
      cwdAtStart: process.cwd(),
      cwdLast: process.cwd(),
      status: "active",
      createdAt: new Date("2026-04-22T15:00:00.000Z"),
      updatedAt: new Date("2026-04-22T15:00:00.000Z"),
    };
    const sessionStore = {
      setRecap: vi.fn(),
      getRequiredSession: vi.fn(() => session),
    };

    agent.setRecapsEnabled(false);
    Object.assign(agent as object, {
      provider: {},
      session,
      sessionStore,
    });

    await (
      agent as unknown as {
        refreshSessionRecap: (signal?: AbortSignal) => Promise<void>;
      }
    ).refreshSessionRecap();

    expect(mocks.generateRecap).not.toHaveBeenCalled();
    expect(sessionStore.setRecap).not.toHaveBeenCalled();
  });

  it("refreshes the recap in the background, one at a time, and tells listeners", async () => {
    const { Agent } = await importAgentModuleWithRecapMocks();
    const agent = new Agent(undefined, undefined, undefined, undefined, { persistSession: false });
    const order: string[] = [];
    let release: (() => void) | undefined;
    const internals = agent as unknown as {
      refreshSessionRecap: () => Promise<void>;
      startRecapRefresh: () => void;
      getSessionRecap: () => string | null;
    };
    let calls = 0;
    internals.refreshSessionRecap = () => {
      const n = ++calls;
      order.push(`start ${n}`);
      return new Promise<void>((resolve) => {
        release = () => {
          order.push(`end ${n}`);
          resolve();
        };
      });
    };
    internals.getSessionRecap = () => "fresh recap";
    const heard: (string | null)[] = [];
    agent.onRecapUpdated((recap) => heard.push(recap));

    internals.startRecapRefresh();
    internals.startRecapRefresh();
    await Promise.resolve();
    expect(order).toEqual(["start 1"]);

    // A capped wait returns while the recap is still being written.
    await agent.waitForPendingRecap(10);
    expect(heard).toEqual([]);

    release?.();
    await new Promise((r) => setTimeout(r, 0));
    expect(order).toEqual(["start 1", "end 1", "start 2"]);
    release?.();
    await agent.waitForPendingRecap();
    expect(order).toEqual(["start 1", "end 1", "start 2", "end 2"]);
    expect(heard.at(-1)).toBe("fresh recap");
  });
});
