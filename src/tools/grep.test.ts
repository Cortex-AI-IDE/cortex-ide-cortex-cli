import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { cleanEnv, executeGrep } from "./grep";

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

describe("executeGrep", () => {
  it("requires a pattern", async () => {
    const dir = makeTempDir("cortex-grep-");
    expect(await executeGrep({ pattern: "" }, dir)).toEqual({ success: false, error: "pattern is required" });
  });

  it("finds matches with file and line, sorted into per-file groups", async () => {
    const dir = makeTempDir("cortex-grep-");
    fs.writeFileSync(path.join(dir, "a.txt"), "hello world\nsecond line\n");
    fs.writeFileSync(path.join(dir, "b.txt"), "goodbye\n");

    const result = await executeGrep({ pattern: "hello" }, dir);
    expect(result.success).toBe(true);
    expect(result.output).toContain("a.txt:");
    expect(result.output).toContain("Line 1: hello world");
    expect(result.output).not.toContain("b.txt");
    expect(result.output).toContain("Found 1 matches");
  });

  it("reports no matches cleanly", async () => {
    const dir = makeTempDir("cortex-grep-");
    fs.writeFileSync(path.join(dir, "a.txt"), "hello\n");
    const result = await executeGrep({ pattern: "zzz-not-present" }, dir);
    expect(result.success).toBe(true);
    expect(result.output).toContain("No matches found.");
  });

  it("honours the include glob", async () => {
    const dir = makeTempDir("cortex-grep-");
    fs.writeFileSync(path.join(dir, "a.txt"), "hello\n");
    fs.writeFileSync(path.join(dir, "b.md"), "hello\n");

    const txt = await executeGrep({ pattern: "hello", include: "*.txt" }, dir);
    expect(txt.output).toContain("a.txt");
    expect(txt.output).not.toContain("b.md");

    const md = await executeGrep({ pattern: "hello", include: "*.md" }, dir);
    expect(md.output).toContain("b.md");
    expect(md.output).not.toContain("a.txt");
  });

  it("searches a single file target", async () => {
    const dir = makeTempDir("cortex-grep-");
    const file = path.join(dir, "a.txt");
    fs.writeFileSync(file, "hello target\n");
    fs.writeFileSync(path.join(dir, "b.txt"), "hello other\n");

    const result = await executeGrep({ pattern: "hello", path: file }, dir);
    expect(result.success).toBe(true);
    expect(result.output).toContain("hello target");
    expect(result.output).not.toContain("hello other");
  });
});

describe("cleanEnv", () => {
  it("drops RIPGREP_CONFIG_PATH so a user config cannot alter tool searches", () => {
    const previous = process.env.RIPGREP_CONFIG_PATH;
    process.env.RIPGREP_CONFIG_PATH = "/tmp/rg.conf";
    try {
      expect(cleanEnv().RIPGREP_CONFIG_PATH).toBeUndefined();
    } finally {
      if (previous === undefined) delete process.env.RIPGREP_CONFIG_PATH;
      else process.env.RIPGREP_CONFIG_PATH = previous;
    }
  });
});
