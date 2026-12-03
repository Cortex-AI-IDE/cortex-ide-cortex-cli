import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { executeGlob } from "./glob";

let tmp: string | null = null;

function toPosix(value: string): string {
  return value.split(path.sep).join("/");
}

afterEach(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

function makeTree(): string {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-glob-"));
  fs.mkdirSync(path.join(tmp, "src", "nested"), { recursive: true });
  fs.writeFileSync(path.join(tmp, "README.md"), "# hi");
  fs.writeFileSync(path.join(tmp, "src", "index.ts"), "");
  fs.writeFileSync(path.join(tmp, "src", "index.test.ts"), "");
  fs.writeFileSync(path.join(tmp, "src", "nested", "deep.ts"), "");
  return tmp;
}

describe("executeGlob", () => {
  it("matches files with a ** pattern", async () => {
    const cwd = makeTree();
    const result = await executeGlob({ pattern: "**/*.ts" }, cwd);
    expect(result.success).toBe(true);
    // The tool prints paths as the OS spells them (`src\index.ts` on Windows), and
    // it should: the user copies those into a shell. Compare in one spelling.
    const lines = (result.output ?? "").split("\n").map(toPosix);
    expect(lines).toContain("src/index.ts");
    expect(lines).toContain("src/index.test.ts");
    expect(lines).toContain("src/nested/deep.ts");
    expect(lines).not.toContain("README.md");
  });

  it("matches basename patterns anywhere (gitignore semantics)", async () => {
    const cwd = makeTree();
    const result = await executeGlob({ pattern: "*.md" }, cwd);
    expect(result.success).toBe(true);
    expect(result.output).toContain("README.md");
  });

  it("respects a path filter and rebases results to the working directory", async () => {
    const cwd = makeTree();
    const result = await executeGlob({ pattern: "**/*.ts", path: "src/nested" }, cwd);
    expect(result.success).toBe(true);
    expect(result.output).toContain(path.join("src", "nested", "deep.ts"));
    expect(result.output).not.toContain(path.join("src", "index.ts"));
  });

  it("returns a message when nothing matches", async () => {
    const cwd = makeTree();
    const result = await executeGlob({ pattern: "**/*.py" }, cwd);
    expect(result.success).toBe(true);
    expect(result.output).toBe("No files matched.");
  });

  it("requires a pattern", async () => {
    const result = await executeGlob({ pattern: "  " }, "/tmp");
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/pattern is required/);
  });
});
