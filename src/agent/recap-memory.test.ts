import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";

async function importAgentWithRecapMemoryMocks() {
  // The agent writes memory under its working directory; keep that a temp dir
  // so a mock that fails to apply can never touch this repo's MEMORY.md.
  vi.spyOn(process, "cwd").mockReturnValue(fs.mkdtempSync(path.join(os.tmpdir(), "cortex-recap-mem-")));
  vi.resetModules();

  const generateRecap = vi.fn(async () => ({
    recap: "Wrote the export tests. Next: wire the CSV parser.",
    modelId: "grok-4.20-non-reasoning",
    usage: { inputTokens: 10, outputTokens: 4, totalTokens: 14 },
  }));
  const upsertMemoryEntry = vi.fn(() => true);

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
        content: "Write the export tests.",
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

  vi.doMock("../memory/project-memory", () => ({
    getMemoryFilePath: vi.fn(() => "/tmp/unused/MEMORY.md"),
    readProjectMemory: vi.fn(() => null),
    upsertMemoryEntry,
    updateConversationSummary: vi.fn(() => true),
  }));

  const mod = await import("./agent");
  return { ...mod, mocks: { generateRecap, upsertMemoryEntry } };
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetModules();
  vi.doUnmock("../llm/client");
  vi.doUnmock("../storage/index");
  vi.doUnmock("../memory/project-memory");
});

function assignSessionState(agent: object): void {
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
  Object.assign(agent, { provider: {}, session, sessionStore });
}

describe("recap to project memory", () => {
  it("appends the generated recap to project memory after persisting it", async () => {
    const { Agent, mocks } = await importAgentWithRecapMemoryMocks();
    const agent = new Agent(undefined, undefined, undefined, undefined, { persistSession: false });
    assignSessionState(agent as object);

    await (agent as unknown as { refreshSessionRecap: (signal?: AbortSignal) => Promise<void> }).refreshSessionRecap();

    expect(mocks.generateRecap).toHaveBeenCalled();
    expect(mocks.upsertMemoryEntry).toHaveBeenCalledTimes(1);
    expect(mocks.upsertMemoryEntry).toHaveBeenCalledWith(
      process.cwd(),
      "session-1",
      "Wrote the export tests. Next: wire the CSV parser.",
    );
  });

  it("does not touch memory when recaps are disabled", async () => {
    const { Agent, mocks } = await importAgentWithRecapMemoryMocks();
    const agent = new Agent(undefined, undefined, undefined, undefined, { persistSession: false });
    assignSessionState(agent as object);
    agent.setRecapsEnabled(false);

    await (agent as unknown as { refreshSessionRecap: (signal?: AbortSignal) => Promise<void> }).refreshSessionRecap();

    expect(mocks.generateRecap).not.toHaveBeenCalled();
    expect(mocks.upsertMemoryEntry).not.toHaveBeenCalled();
  });

  it("never throws when the memory write itself fails", async () => {
    const { Agent, mocks } = await importAgentWithRecapMemoryMocks();
    mocks.upsertMemoryEntry.mockImplementation(() => {
      throw new Error("disk is read-only");
    });
    const agent = new Agent(undefined, undefined, undefined, undefined, { persistSession: false });
    assignSessionState(agent as object);

    await expect(
      (agent as unknown as { refreshSessionRecap: (signal?: AbortSignal) => Promise<void> }).refreshSessionRecap(),
    ).resolves.toBeUndefined();
  });
});
