import { createHash } from "crypto";
import fs from "fs";
import path from "path";
import type { WorkspaceInfo } from "../types/index";
import { findGitRoot } from "../utils/git-root";
import { getDatabase } from "./db";

interface WorkspaceRow {
  id: string;
  scope_key: string;
  canonical_path: string;
  git_root: string | null;
  display_name: string;
  last_seen_at: string;
}

export interface ResolvedWorkspace {
  scopeKey: string;
  canonicalPath: string;
  gitRoot: string | null;
  displayName: string;
}

export interface RecentProject {
  /** Directory to switch to: the git root when there is one, else the folder. */
  path: string;
  name: string;
  lastSeenAt: Date;
}

/** Upper bound on rows scanned when building the recent-projects list. */
const MAX_WORKSPACE_SCAN = 200;

/** Workspaces this machine has opened, most recently seen first. */
export function listWorkspaces(limit = 20): RecentProject[] {
  const wanted = Math.max(1, limit);
  // Scan more rows than requested so folders that no longer exist don't eat
  // into the limit; the scan is capped because the table stays small.
  const rows = getDatabase()
    .prepare(`
      SELECT id, scope_key, canonical_path, git_root, display_name, last_seen_at
      FROM workspaces
      ORDER BY last_seen_at DESC
      LIMIT ?
    `)
    .all(Math.max(wanted, MAX_WORKSPACE_SCAN)) as WorkspaceRow[];

  const recent: RecentProject[] = [];
  for (const row of rows) {
    if (recent.length >= wanted) break;
    const target = row.git_root || row.canonical_path;
    // Deleted or moved folders (e.g. temp dirs from scripts) are skipped rather
    // than shown as dead entries in the /project picker.
    if (!isDirectory(target)) continue;
    recent.push({
      path: target,
      name: row.display_name,
      lastSeenAt: new Date(row.last_seen_at),
    });
  }

  return recent;
}

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

export function ensureWorkspace(cwd: string): WorkspaceInfo {
  const resolved = resolveWorkspace(cwd);
  const now = new Date().toISOString();
  const id = createHash("sha1").update(resolved.scopeKey).digest("hex").slice(0, 16);
  const db = getDatabase();

  db.prepare(`
    INSERT INTO workspaces (id, scope_key, canonical_path, git_root, display_name, last_seen_at)
    VALUES (@id, @scope_key, @canonical_path, @git_root, @display_name, @last_seen_at)
    ON CONFLICT(scope_key) DO UPDATE SET
      canonical_path = excluded.canonical_path,
      git_root = excluded.git_root,
      display_name = excluded.display_name,
      last_seen_at = excluded.last_seen_at
  `).run({
    id,
    scope_key: resolved.scopeKey,
    canonical_path: resolved.canonicalPath,
    git_root: resolved.gitRoot,
    display_name: resolved.displayName,
    last_seen_at: now,
  });

  const row = db
    .prepare(`
    SELECT id, scope_key, canonical_path, git_root, display_name, last_seen_at
    FROM workspaces
    WHERE scope_key = ?
  `)
    .get(resolved.scopeKey) as WorkspaceRow | undefined;

  if (!row) {
    throw new Error(`Failed to resolve workspace for ${cwd}`);
  }

  return toWorkspaceInfo(row);
}

export function resolveWorkspace(cwd: string): ResolvedWorkspace {
  const canonicalPath = fs.realpathSync.native(cwd);
  const gitRoot = findGitRoot(canonicalPath);
  const scopePath = gitRoot || canonicalPath;

  return {
    scopeKey: scopePath,
    canonicalPath,
    gitRoot,
    displayName: path.basename(scopePath) || "workspace",
  };
}

function toWorkspaceInfo(row: WorkspaceRow): WorkspaceInfo {
  return {
    id: row.id,
    scopeKey: row.scope_key,
    canonicalPath: row.canonical_path,
    gitRoot: row.git_root,
    displayName: row.display_name,
    lastSeenAt: new Date(row.last_seen_at),
  };
}
