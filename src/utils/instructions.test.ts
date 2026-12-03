import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { loadCustomInstructions } from "./instructions";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function writeFile(filePath: string, content: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, content);
}

describe("loadCustomInstructions", () => {
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
    }
  });

  it("returns null when no instruction files exist", () => {
    const home = makeTempDir("cortex-home-");
    const cwd = makeTempDir("cortex-cwd-");

    expect(loadCustomInstructions(cwd, home)).toBeNull();
  });

  it("loads global plus repo-chain AGENTS files in order", () => {
    const home = makeTempDir("cortex-home-");
    const repoRoot = makeTempDir("cortex-repo-");
    const cwd = path.join(repoRoot, "pkg", "feature");
    fs.mkdirSync(path.join(repoRoot, ".git"));
    fs.mkdirSync(cwd, { recursive: true });

    writeFile(path.join(home, ".cortex/cli", "AGENTS.md"), "global instructions");
    writeFile(path.join(repoRoot, "AGENTS.md"), "root instructions");
    writeFile(path.join(repoRoot, "pkg", "AGENTS.md"), "pkg instructions");
    writeFile(path.join(repoRoot, "pkg", "feature", "AGENTS.md"), "feature instructions");

    expect(loadCustomInstructions(cwd, home)).toBe(
      ["global instructions", "root instructions", "pkg instructions", "feature instructions"].join("\n\n"),
    );
  });

  it("prefers AGENTS.override.md over AGENTS.md in the same directory", () => {
    const home = makeTempDir("cortex-home-");
    const repoRoot = makeTempDir("cortex-repo-");
    const cwd = path.join(repoRoot, "nested");
    fs.mkdirSync(path.join(repoRoot, ".git"));
    fs.mkdirSync(cwd, { recursive: true });

    writeFile(path.join(repoRoot, "AGENTS.md"), "root instructions");
    writeFile(path.join(repoRoot, "nested", "AGENTS.md"), "nested base instructions");
    writeFile(path.join(repoRoot, "nested", "AGENTS.override.md"), "nested override instructions");

    expect(loadCustomInstructions(cwd, home)).toBe(["root instructions", "nested override instructions"].join("\n\n"));
  });
});
