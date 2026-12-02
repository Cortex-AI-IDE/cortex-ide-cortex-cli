import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { FileIndex, walkFiles } from "./file-index";

const tempDirs: string[] = [];

function makeTree(structure: Record<string, string>): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-file-index-"));
  tempDirs.push(root);
  for (const [relative, contents] of Object.entries(structure)) {
    const full = path.join(root, relative);
    fs.mkdirSync(path.dirname(full), { recursive: true });
    fs.writeFileSync(full, contents);
  }
  return root;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("walkFiles", () => {
  it("finds nested files without a shell, which is what broke on Windows", () => {
    const root = makeTree({
      "README.md": "# hi",
      "src/index.ts": "",
      "src/deep/nested/thing.ts": "",
    });

    const files = walkFiles(root);

    expect(files).toContain("README.md");
    expect(files).toContain("src/index.ts");
    expect(files).toContain("src/deep/nested/thing.ts");
    expect(files).toHaveLength(3);
  });

  it("returns forward slashed paths on every platform", () => {
    const root = makeTree({ "src/deep/thing.ts": "" });

    const files = walkFiles(root);

    expect(files).toEqual(["src/deep/thing.ts"]);
    expect(files[0]).not.toContain("\\");
  });

  it("skips dependency and build directories instead of spending the cap on them", () => {
    const root = makeTree({
      "app.ts": "",
      "node_modules/left-pad/index.js": "",
      "dist/bundle.js": "",
      ".git/config": "",
      ".venv/lib/python.py": "",
      "__pycache__/mod.pyc": "",
    });

    const files = walkFiles(root);

    expect(files).toEqual(["app.ts"]);
  });

  it("skips binary files that a vision model or editor cannot open as text", () => {
    const root = makeTree({
      "logo.png": "not really a png",
      "notes.md": "",
      "archive.zip": "",
    });

    const files = walkFiles(root);

    expect(files).toEqual(["notes.md"]);
  });

  it("stops at the entry limit so a huge tree cannot hang the UI", () => {
    const structure: Record<string, string> = {};
    for (let i = 0; i < 20; i++) structure[`file-${i}.txt`] = "";
    const root = makeTree(structure);

    const files = walkFiles(root, { limit: 5 });

    expect(files).toHaveLength(5);
  });

  it("stops at the depth limit", () => {
    const root = makeTree({ "a/b/c/d/e/deep.txt": "", "top.txt": "" });

    const files = walkFiles(root, { maxDepth: 2 });

    expect(files).toEqual(["top.txt"]);
  });
});

describe("FileIndex", () => {
  it("answers a filename query in a folder that is not a git repository", async () => {
    const root = makeTree({ "src/agent-tools.ts": "", "src/other.ts": "" });

    const index = new FileIndex(root);
    const matches = await index.match("agent-tools");

    expect(index.size).toBe(2);
    expect(matches[0]).toBe("src/agent-tools.ts");
  });

  it("ranks an exact basename above a path that merely contains the query", async () => {
    const root = makeTree({ "src/config.ts": "", "docs/config-notes.md": "" });

    const index = new FileIndex(root);
    const matches = await index.match("config.ts");

    expect(matches[0]).toBe("src/config.ts");
  });

  it("returns nothing for a query that matches no file", async () => {
    const root = makeTree({ "src/index.ts": "" });

    const index = new FileIndex(root);

    expect(await index.match("zzz-not-here")).toEqual([]);
  });
});
