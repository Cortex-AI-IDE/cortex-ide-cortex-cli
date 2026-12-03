import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";

/**
 * Hoisted on purpose. This file used `vi.doMock("child_process", ...)` inside a
 * per-test import helper, and roughly one run in three the mock did not apply:
 * the real `spawn` ran, `start()` still reported success because a real child
 * does get a pid, and the assertion failed with "Number of calls: 0". A hoisted
 * `vi.mock` is registered before any import in the file, so `delegations.ts`
 * cannot bind the real one. The pid is per-test state on the mock.
 */
const spawnMock = vi.hoisted(() => {
  const fn = vi.fn((_file: string, _args: string[], _options: Record<string, unknown>) => ({
    pid: fn.nextPid,
    unref: vi.fn(),
  })) as unknown as ReturnType<typeof vi.fn> & { nextPid: number };
  fn.nextPid = 0;
  return fn;
});

vi.mock("child_process", async () => {
  const actual = await vi.importActual<typeof import("child_process")>("child_process");
  return { ...actual, spawn: spawnMock };
});

const tempDirs: string[] = [];
let restoreHome: (() => void) | null = null;

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function readStoredDelegationRecord(home: string): Record<string, unknown> {
  const delegationsRoot = path.join(home, ".cortex", "cli", "delegations");
  const projectDirs = fs.readdirSync(delegationsRoot);
  expect(projectDirs).toHaveLength(1);
  const projectDir = path.join(delegationsRoot, projectDirs[0] as string);
  const files = fs.readdirSync(projectDir).filter((file) => file.endsWith(".json"));
  expect(files).toHaveLength(1);
  return JSON.parse(fs.readFileSync(path.join(projectDir, files[0] as string), "utf8")) as Record<string, unknown>;
}

async function importDelegationsModule(options: { home?: string; pid?: number } = {}) {
  vi.resetModules();

  if (options.home) {
    restoreHome?.();
    restoreHome = pointHomeAt(options.home);
  }

  spawnMock.mockClear();
  spawnMock.nextPid = options.pid ?? 0;

  return import("./delegations");
}

afterEach(() => {
  restoreHome?.();
  restoreHome = null;
  for (const dir of tempDirs.splice(0)) {
    try {
      // Windows keeps a directory handle for a moment after its last use and
      // rmdir then reports EBUSY; maxRetries is a Windows-only option, so this
      // costs nothing elsewhere. If it still fails, a leaked temp directory must
      // not turn an assertion that already passed into a red test - the runner
      // cleans its own temp directory up.
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
    } catch {
      // Left to the runner's cleanup.
    }
  }
  vi.restoreAllMocks();
  vi.resetModules();
});

describe("DelegationManager sandbox propagation", () => {
  it("persists sandbox mode in background delegation records", async () => {
    const home = makeTempDir("cortex-delegation-home-");
    const cwd = makeTempDir("cortex-delegation-cwd-");
    const mod = await importDelegationsModule({ home, pid: 2468 });
    const manager = new mod.DelegationManager(() => cwd);

    const result = await manager.start(
      {
        agent: "explore",
        description: "Inspect the repo",
        prompt: "Find the execution path.",
      },
      {
        model: "cortex-test-model",
        sandboxMode: "shuru",
        maxToolRounds: 25,
        maxTokens: 2048,
      },
    );

    expect(result.success).toBe(true);
    expect(spawnMock).toHaveBeenCalledWith(
      process.execPath,
      expect.arrayContaining(["--directory", cwd]),
      expect.objectContaining({ cwd }),
    );

    const record = readStoredDelegationRecord(home) as {
      sandboxMode: string;
      pid: number;
    };

    expect(record.sandboxMode).toBe("shuru");
    expect(record.pid).toBe(2468);
  });

  it("persists sandbox settings in background delegation records", async () => {
    const home = makeTempDir("cortex-delegation-home-");
    const cwd = makeTempDir("cortex-delegation-cwd-");
    const mod = await importDelegationsModule({ home, pid: 3579 });
    const manager = new mod.DelegationManager(() => cwd);

    const sandboxSettings = {
      allowNet: true,
      allowedHosts: ["api.openai.com"],
      cpus: 4,
      memory: 4096,
    };

    await manager.start(
      {
        agent: "explore",
        description: "Inspect",
        prompt: "Look around",
      },
      {
        model: "cortex-test-model",
        sandboxMode: "shuru",
        sandboxSettings,
        maxToolRounds: 25,
        maxTokens: 2048,
      },
    );

    const record = readStoredDelegationRecord(home) as {
      sandboxMode: string;
      sandboxSettings?: {
        allowNet: boolean;
        allowedHosts: string[];
        cpus: number;
        memory: number;
      };
    };

    expect(record.sandboxMode).toBe("shuru");
    expect(record.sandboxSettings).toEqual(sandboxSettings);
  });
});
