import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("ai", async () => {
  const actual = await vi.importActual<typeof import("ai")>("ai");
  return { ...actual, streamText: vi.fn() };
});

/**
 * The parent turn's watchdog disarms while a tool is pending, so a provider
 * that goes silent mid-sub-agent used to hang the whole turn forever. The
 * sub-agent stream needs its own watchdog.
 */
describe("sub-agent stream watchdog", () => {
  let tmp: string;

  beforeEach(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-subagent-wd-"));
    vi.stubEnv("HOME", tmp);
    vi.stubEnv("USERPROFILE", tmp);
    vi.stubEnv("CORTEX_HOME", tmp);
    vi.stubEnv("CORTEX_DISABLE_KEYRING", "1");
    vi.stubEnv("CORTEX_STREAM_IDLE_TIMEOUT_MS", "50");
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

  it("fails the task when the provider goes silent instead of hanging", async () => {
    const { streamText } = await import("ai");
    const { Agent } = await import("./agent");

    // A stream that emits nothing and never closes until aborted.
    vi.mocked(streamText).mockImplementation(((opts: { abortSignal?: AbortSignal }) => {
      const signal = opts.abortSignal;
      const fullStream = (async function* () {
        await new Promise<never>((_, reject) => {
          const fail = () => reject(signal?.reason ?? new Error("aborted"));
          if (signal?.aborted) fail();
          signal?.addEventListener("abort", fail, { once: true });
        });
      })();
      return { fullStream, response: new Promise(() => {}) };
    }) as never);

    const agent = new Agent("test-key", undefined, "gpt-5.2", undefined, {
      persistSession: false,
      provider: "openai",
    });
    const result = await agent.runTaskRequest({
      agent: "explore",
      description: "silent provider",
      prompt: "say hi",
    });

    expect(result.success).toBe(false);
    expect(result.output).toMatch(/timed out/i);
  }, 15_000);
});
