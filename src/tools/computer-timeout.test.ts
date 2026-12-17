import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("child_process", async () => {
  const actual = await vi.importActual<typeof import("child_process")>("child_process");
  return { ...actual, execFile: vi.fn() };
});

import { execFile } from "child_process";
import { runAgentDesktop } from "./computer";

describe("runAgentDesktop timeout", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("gives execFile a timeout so a hung helper cannot hang the tool call", async () => {
    let captured: { timeout?: number } = {};
    vi.mocked(execFile).mockImplementation(((...args: unknown[]) => {
      captured = args[2] as { timeout?: number };
      const cb = args[args.length - 1] as (err: Error | null, stdout: string, stderr: string) => void;
      cb(Object.assign(new Error("spawn timed out"), { killed: true, signal: "SIGTERM" }), "", "");
      return {} as never;
    }) as never);

    const result = await runAgentDesktop(["screenshot"], process.cwd());

    expect(captured.timeout).toBeGreaterThan(0);
    expect(result.success).toBe(false);
    expect(result.error).toBeTruthy();
  });
});
