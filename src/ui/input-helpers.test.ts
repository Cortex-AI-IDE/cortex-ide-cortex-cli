import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { CustomSubagentConfig } from "../utils/settings";
import { buildCustomSubagentSlashPrompt, parseCustomSubagentSlashCommand, readGitBranch } from "./input-helpers";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function subagent(name: string): CustomSubagentConfig {
  return { name } as CustomSubagentConfig;
}

describe("parseCustomSubagentSlashCommand", () => {
  // "audit"/"auditor" are not built-in slash commands ("/review" is one).
  const agents = [subagent("audit"), subagent("auditor")];

  it("ignores non-slash input and built-in commands", () => {
    expect(parseCustomSubagentSlashCommand("audit this", agents)).toBeNull();
    expect(parseCustomSubagentSlashCommand("/model gpt", agents)).toBeNull();
    expect(parseCustomSubagentSlashCommand("/review check x", agents)).toBeNull();
    expect(parseCustomSubagentSlashCommand("/", agents)).toBeNull();
  });

  it("matches the longest sub-agent name first", () => {
    expect(parseCustomSubagentSlashCommand("/auditor check x", agents)).toEqual({
      agentName: "auditor",
      prompt: "check x",
    });
    expect(parseCustomSubagentSlashCommand("/audit check x", agents)).toEqual({
      agentName: "audit",
      prompt: "check x",
    });
  });

  it("is case-insensitive and allows an empty prompt", () => {
    expect(parseCustomSubagentSlashCommand("/AUDITOR", agents)).toEqual({ agentName: "auditor", prompt: "" });
  });

  it("returns null when no sub-agent matches", () => {
    expect(parseCustomSubagentSlashCommand("/unknown do things", agents)).toBeNull();
  });
});

describe("buildCustomSubagentSlashPrompt", () => {
  it("names the agent and carries the user request", () => {
    const prompt = buildCustomSubagentSlashPrompt("reviewer", "check the diff");
    expect(prompt).toContain('"reviewer"');
    expect(prompt).toContain("check the diff");
    expect(prompt).toContain("task");
  });
});

describe("readGitBranch", () => {
  it("reads the current branch of a repo", () => {
    const dir = makeTempDir("cortex-branch-");
    execFileSync("git", ["init", "-b", "test-branch"], { cwd: dir, stdio: "ignore" });
    // rev-parse HEAD needs at least one commit to resolve.
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "x"], {
      cwd: dir,
      stdio: "ignore",
    });
    expect(readGitBranch(dir)).toBe("test-branch");
  });

  it("returns null for a detached HEAD", () => {
    const dir = makeTempDir("cortex-detached-");
    execFileSync("git", ["init", "-b", "main"], { cwd: dir, stdio: "ignore" });
    execFileSync("git", ["-c", "user.email=t@t", "-c", "user.name=t", "commit", "--allow-empty", "-m", "x"], {
      cwd: dir,
      stdio: "ignore",
    });
    execFileSync("git", ["checkout", "--detach"], { cwd: dir, stdio: "ignore" });
    expect(readGitBranch(dir)).toBeNull();
  });

  it("returns null outside a repo instead of throwing", () => {
    const dir = makeTempDir("cortex-norepo-");
    expect(readGitBranch(dir)).toBeNull();
  });
});
