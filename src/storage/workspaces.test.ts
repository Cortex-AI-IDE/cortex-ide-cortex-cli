import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { closeDatabase, getDatabase } from "./db";
import { listWorkspaces } from "./workspaces";

const originalDbPath = process.env.CORTEX_DB_PATH;

describe("listWorkspaces", () => {
  let tempRoot = "";
  let tempDbDir = "";
  let liveDir = "";

  beforeEach(() => {
    // A fixed parent under os.tmpdir() was shared by every run, and afterEach
    // removed it: two concurrent suites deleted each other's directories and one
    // failed with "ENOENT: mkdir /tmp/cortex-workspace-tests". Unique per test.
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-workspace-tests-"));
    tempDbDir = fs.mkdtempSync(path.join(tempRoot, "db-"));
    liveDir = fs.mkdtempSync(path.join(tempRoot, "live-"));
    process.env.CORTEX_DB_PATH = path.join(tempDbDir, "cortex.db");
    closeDatabase();
  });

  afterEach(() => {
    closeDatabase();
    if (originalDbPath === undefined) delete process.env.CORTEX_DB_PATH;
    else process.env.CORTEX_DB_PATH = originalDbPath;
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  function insertWorkspace(name: string, canonicalPath: string, lastSeenAt: string) {
    getDatabase()
      .prepare(`
        INSERT INTO workspaces (id, scope_key, canonical_path, git_root, display_name, last_seen_at)
        VALUES (?, ?, ?, NULL, ?, ?)
      `)
      .run(name, canonicalPath, canonicalPath, name, lastSeenAt);
  }

  it("skips workspaces whose folder no longer exists", () => {
    const missing = path.join(tempRoot, "deleted-project");
    insertWorkspace("deleted-project", missing, "2026-05-02T10:00:00.000Z");
    insertWorkspace("live-project", liveDir, "2026-05-01T10:00:00.000Z");

    expect(listWorkspaces(10).map((project) => project.path)).toEqual([liveDir]);
  });

  it("still fills the limit when dead entries are newest", () => {
    for (let i = 0; i < 5; i++) {
      insertWorkspace(`gone-${i}`, path.join(tempRoot, `gone-${i}`), `2026-05-10T10:00:0${i}.000Z`);
    }
    insertWorkspace("live-project", liveDir, "2026-05-01T10:00:00.000Z");

    const recent = listWorkspaces(1);
    expect(recent).toHaveLength(1);
    expect(recent[0]?.path).toBe(liveDir);
  });

  it("returns live workspaces newest first", () => {
    const older = fs.mkdtempSync(path.join(tempRoot, "older-"));
    insertWorkspace("live-project", liveDir, "2026-05-03T10:00:00.000Z");
    insertWorkspace("older", older, "2026-05-01T10:00:00.000Z");

    expect(listWorkspaces(10).map((project) => project.path)).toEqual([liveDir, older]);
    fs.rmSync(older, { recursive: true, force: true });
  });
});
