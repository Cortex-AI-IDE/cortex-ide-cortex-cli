import { describe, expect, it } from "vitest";
import { resolveShell } from "../tools/shell";
import { buildHookSpawn, execCommandHook, executeHooks } from "./executor";
import type { HookInput } from "./types";

const sessionStart: HookInput = {
  hook_event_name: "SessionStart",
  source: "startup",
  cwd: process.cwd(),
};

// Every command below is written so it means the same thing in sh and in
// PowerShell, because the suite also runs on Windows.
const SUCCEEDS = "echo hello";
const BLOCKS = "exit 2";

describe("buildHookSpawn", () => {
  it("uses PowerShell on Windows when Git Bash is absent", () => {
    // A plain Windows machine: no Git installed, nothing extra on PATH.
    const shell = resolveShell({ platform: "win32", env: { Path: "C:\\Windows" }, exists: () => false });

    const spawn = buildHookSpawn("echo hi", shell);

    expect(spawn.file).toBe("powershell.exe");
    expect(spawn.args).toEqual(["-NoProfile", "-NonInteractive", "-Command", "echo hi"]);
  });

  it("uses Git Bash on Windows when the user points CORTEX_SHELL at it", () => {
    const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
    const shell = resolveShell({
      platform: "win32",
      env: { CORTEX_SHELL: gitBash },
      exists: () => true,
    });

    const spawn = buildHookSpawn("echo hi", shell);

    expect(spawn.file).toBe(gitBash);
    expect(spawn.args).toEqual(["-c", "echo hi"]);
  });

  it("passes the command through unchanged on POSIX", () => {
    const shell = resolveShell({ platform: "linux", env: {} });
    const command = "node scripts/check.js --strict && echo done";

    const spawn = buildHookSpawn(command, shell);

    expect(spawn.file).toBe("/bin/sh");
    expect(spawn.args).toEqual(["-c", command]);
  });
});

describe("execCommandHook", () => {
  it("resolves success for a hook that exits 0", async () => {
    const result = await execCommandHook({ type: "command", command: SUCCEEDS }, sessionStart, process.cwd());

    expect(result.outcome).toBe("success");
    expect(result.exitCode).toBe(0);
    expect(result.command).toBe(SUCCEEDS);
  });

  it("treats exit code 2 as blocking, which is what stops a tool call", async () => {
    const result = await execCommandHook({ type: "command", command: BLOCKS }, sessionStart, process.cwd());

    expect(result.outcome).toBe("blocking");
    expect(result.exitCode).toBe(2);
  });

  it("parses a JSON object on stdout into hook output", async () => {
    const result = await execCommandHook(
      { type: "command", command: `echo '{"continue":false,"stopReason":"token budget"}'` },
      sessionStart,
      process.cwd(),
    );

    expect(result.outcome).toBe("success");
    expect(result.output?.continue).toBe(false);
    expect(result.output?.stopReason).toBe("token budget");
  });

  it("leaves plain text on stdout unparsed", async () => {
    const result = await execCommandHook({ type: "command", command: SUCCEEDS }, sessionStart, process.cwd());

    expect(result.output).toBeUndefined();
  });

  it("names the shell when the hook cannot be started at all", async () => {
    const result = await execCommandHook({ type: "command", command: SUCCEEDS }, sessionStart, "/definitely/not/here");

    expect(result.outcome).toBe("non_blocking_error");
    expect(result.stderr).toContain("hook shell:");
  });

  it("gives up after the hook timeout and reports it", async () => {
    const result = await execCommandHook(
      { type: "command", command: "sleep 5", timeout: 1 },
      sessionStart,
      process.cwd(),
    );

    expect(result.outcome).toBe("non_blocking_error");
    expect(result.stderr).toContain("timed out");
  }, 10_000);
});

describe("executeHooks", () => {
  it("returns an empty aggregate without spawning anything when no hooks are configured", async () => {
    const result = await executeHooks([], sessionStart, process.cwd());

    expect(result.blocked).toBe(false);
    expect(result.results).toEqual([]);
  });

  it("blocks the tool call when any hook blocks", async () => {
    const result = await executeHooks(
      [
        { type: "command", command: SUCCEEDS },
        { type: "command", command: BLOCKS },
      ],
      sessionStart,
      process.cwd(),
    );

    expect(result.blocked).toBe(true);
    expect(result.blockingErrors).toHaveLength(1);
    expect(result.blockingErrors[0].stderr).toContain("blocking");
  });
});
