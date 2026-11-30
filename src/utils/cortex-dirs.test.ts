import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ensureCortexDirs,
  getCortexRoot,
  getCortexSubdir,
  getExperimentsDir,
  getMemoryDir,
  getShotsDir,
  scratchRulesSection,
} from "./cortex-dirs";

const tempDirs: string[] = [];

function makeTempDir(prefix: string): string {
  // os.tmpdir() on purpose: a temp dir inside the repo would make findGitRoot()
  // resolve to the real project root and create directories there.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("cortex dirs", () => {
  it("creates memory, shots and experiments under .cortex", () => {
    const cwd = makeTempDir("cortex-dirs-");

    expect(ensureCortexDirs(cwd)).toBe(true);

    for (const name of ["memory", "shots", "experiments"]) {
      expect(fs.statSync(path.join(cwd, ".cortex", name)).isDirectory()).toBe(true);
    }
  });

  it("is idempotent and never wipes existing content", () => {
    const cwd = makeTempDir("cortex-dirs-");

    expect(ensureCortexDirs(cwd)).toBe(true);
    fs.writeFileSync(`${getShotsDir(cwd)}/keep.png`, "png");
    expect(ensureCortexDirs(cwd)).toBe(true);

    expect(fs.readFileSync(path.join(getShotsDir(cwd), "keep.png"), "utf-8")).toBe("png");
    expect(fs.existsSync(getExperimentsDir(cwd))).toBe(true);
  });

  it("resolves the git root so subdirectories share one .cortex", () => {
    const repoRoot = makeTempDir("cortex-dirs-repo-");
    fs.mkdirSync(path.join(repoRoot, ".git"));
    const subdir = path.join(repoRoot, "pkg", "feature");
    fs.mkdirSync(subdir, { recursive: true });

    expect(ensureCortexDirs(subdir)).toBe(true);

    expect(getCortexRoot(subdir)).toBe(path.join(repoRoot, ".cortex"));
    expect(fs.existsSync(path.join(repoRoot, ".cortex", "shots"))).toBe(true);
    expect(fs.existsSync(path.join(subdir, ".cortex"))).toBe(false);
  });

  it("points every helper at its own subdirectory", () => {
    const cwd = makeTempDir("cortex-dirs-");

    expect(getMemoryDir(cwd)).toBe(path.join(cwd, ".cortex", "memory"));
    expect(getShotsDir(cwd)).toBe(path.join(cwd, ".cortex", "shots"));
    expect(getExperimentsDir(cwd)).toBe(path.join(cwd, ".cortex", "experiments"));
    expect(getCortexSubdir(cwd, "cli")).toBe(path.join(cwd, ".cortex", "cli"));
  });

  it("returns false instead of throwing when .cortex cannot be created", () => {
    const cwd = makeTempDir("cortex-dirs-");
    fs.writeFileSync(path.join(cwd, ".cortex"), "not a directory");

    expect(ensureCortexDirs(cwd)).toBe(false);
  });

  it("builds a scratch rules section naming both directories", () => {
    const cwd = makeTempDir("cortex-dirs-");

    const section = scratchRulesSection(cwd);

    expect(section).toContain("Where your scratch files go");
    expect(section).toContain(getShotsDir(cwd));
    expect(section).toContain(getExperimentsDir(cwd));
    expect(section).toContain("Never put these in the project root");
  });

  it("returns an empty section without a working directory", () => {
    expect(scratchRulesSection("")).toBe("");
  });
});
