import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { getMemoryFilePath, readProjectMemory, updateConversationSummary, upsertMemoryEntry } from "./project-memory";

function makeTempDir(prefix: string): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

describe("project memory", () => {
  it("returns null when no memory file exists", () => {
    const cwd = makeTempDir("cortex-mem-");
    expect(readProjectMemory(cwd)).toBeNull();
  });

  it("creates the memory file under .cortex/memory/MEMORY.md with a dated entry", () => {
    const cwd = makeTempDir("cortex-mem-");

    expect(upsertMemoryEntry(cwd, "abc123", "Fixed the parser truncation bug")).toBe(true);

    const expectedPath = path.join(cwd, ".cortex", "memory", "MEMORY.md");
    expect(getMemoryFilePath(cwd)).toBe(expectedPath);
    const content = readProjectMemory(cwd);
    expect(content).toContain("# Project Memory");
    expect(content).toMatch(/## \d{4}-\d{2}-\d{2} · session abc123/);
    expect(content).toContain("Fixed the parser truncation bug");
  });

  it("replaces the entry for the same session instead of duplicating it", () => {
    const cwd = makeTempDir("cortex-mem-");

    upsertMemoryEntry(cwd, "abc123", "First recap");
    upsertMemoryEntry(cwd, "abc123", "Second recap, updated");

    const content = readProjectMemory(cwd);
    expect(content).toContain("Second recap, updated");
    expect(content).not.toContain("First recap");
    expect(content?.match(/session abc123/g)).toHaveLength(1);
  });

  it("keeps separate entries for different sessions", () => {
    const cwd = makeTempDir("cortex-mem-");

    upsertMemoryEntry(cwd, "one111", "Session one work");
    upsertMemoryEntry(cwd, "two222", "Session two work");

    const content = readProjectMemory(cwd);
    expect(content).toContain("Session one work");
    expect(content).toContain("Session two work");
  });

  it("uses the git root so subdirectories share one memory file", () => {
    const repoRoot = makeTempDir("cortex-mem-repo-");
    fs.mkdirSync(path.join(repoRoot, ".git"));
    const subdir = path.join(repoRoot, "pkg", "feature");
    fs.mkdirSync(subdir, { recursive: true });

    upsertMemoryEntry(subdir, "abc123", "Work done in subdir");

    expect(fs.existsSync(path.join(repoRoot, ".cortex", "memory", "MEMORY.md"))).toBe(true);
    expect(fs.existsSync(path.join(subdir, ".cortex"))).toBe(false);
  });

  it("trims the oldest entries once the file exceeds the 8KB cap", () => {
    const cwd = makeTempDir("cortex-mem-");
    const bigRecap = "x".repeat(900);

    for (let i = 0; i < 15; i++) {
      upsertMemoryEntry(cwd, `session-${i}`, `${bigRecap} ${i}`);
    }

    const filePath = getMemoryFilePath(cwd);
    const size = fs.statSync(filePath).size;
    expect(size).toBeLessThanOrEqual(8 * 1024);
    const content = fs.readFileSync(filePath, "utf-8");
    expect(content).toContain("session-14");
    expect(content).not.toContain("session-0 ");
  });

  it("keeps Cortex Desktop's own sections when trimming the shared file", () => {
    const cwd = makeTempDir("cortex-mem-");
    const filePath = getMemoryFilePath(cwd);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      [
        "# demo Memory Index",
        "",
        "## Conversation Summary (auto-updated on compaction)",
        "Desktop summary line",
        "",
        "## Other Memories",
        "- Desktop note: checks are bun run typecheck",
        "",
      ].join("\n"),
    );

    for (let i = 0; i < 15; i++) upsertMemoryEntry(cwd, `session-${i}`, `${"y".repeat(900)} ${i}`);

    const content = fs.readFileSync(filePath, "utf-8");
    expect(Buffer.byteLength(content)).toBeLessThanOrEqual(8 * 1024);
    expect(content).toContain("# demo Memory Index");
    expect(content).toContain("Desktop summary line");
    expect(content).toContain("Desktop note: checks are bun run typecheck");
    expect(content).toContain("session-14");
    expect(content).not.toContain("session session-0\n");
  });

  it("truncates over-long recap bodies", () => {
    const cwd = makeTempDir("cortex-mem-");

    upsertMemoryEntry(cwd, "abc123", "y".repeat(5_000));

    const content = readProjectMemory(cwd) ?? "";
    expect(content.length).toBeLessThan(2_000);
    expect(content).toContain("…");
  });

  it("returns false and never throws when the path is unwritable", () => {
    const cwd = makeTempDir("cortex-mem-");
    // Make ".cortex" a plain file so mkdirSync for the memory dir must fail.
    fs.writeFileSync(path.join(cwd, ".cortex"), "not a directory");

    expect(upsertMemoryEntry(cwd, "abc123", "should fail safely")).toBe(false);
    expect(readProjectMemory(cwd)).toBeNull();
  });

  it("returns false for empty text", () => {
    const cwd = makeTempDir("cortex-mem-");
    expect(upsertMemoryEntry(cwd, "abc123", "   ")).toBe(false);
    expect(readProjectMemory(cwd)).toBeNull();
  });

  it("puts the compaction checkpoint in the Conversation Summary section", () => {
    const cwd = makeTempDir("cortex-mem-");
    const filePath = getMemoryFilePath(cwd);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(
      filePath,
      [
        "# demo Memory Index",
        "",
        "## Conversation Summary (auto-updated on compaction)",
        "Last compacted: (none yet)",
        "",
        "## Other Memories",
        "- Desktop note",
        "",
      ].join("\n"),
    );
    upsertMemoryEntry(cwd, "s1", "Recap one.");

    updateConversationSummary(cwd, "s1", "# Title\n## Goal\nShip it\n### Done\n- [x] tests");
    let content = fs.readFileSync(filePath, "utf-8");
    expect(content).toMatch(
      /## Conversation Summary \(auto-updated on compaction\)\nLast compacted: \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC · session s1/,
    );
    expect(content).not.toContain("(none yet)");
    expect(content).toContain("### Title\n### Goal\nShip it\n#### Done");
    expect(content).toContain("- Desktop note");
    expect(content).toContain("Recap one.");
    expect(content.match(/^## /gm)?.length).toBe(3);

    updateConversationSummary(cwd, "s2", "## Goal\nSecond checkpoint");
    content = fs.readFileSync(filePath, "utf-8");
    expect(content).toContain("Second checkpoint");
    expect(content).not.toContain("Ship it");
    expect(content.match(/Conversation Summary/g)?.length).toBe(1);
  });

  it("adds the summary section when the file has none", () => {
    const cwd = makeTempDir("cortex-mem-");
    upsertMemoryEntry(cwd, "s1", "Recap one.");
    updateConversationSummary(cwd, "s1", "## Goal\nKeep going");
    const content = readProjectMemory(cwd) ?? "";
    expect(content.indexOf("Conversation Summary")).toBeLessThan(content.indexOf("Recap one."));
    expect(content).toContain("### Goal");
  });
});
