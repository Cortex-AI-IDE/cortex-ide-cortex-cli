import { execFile } from "child_process";
import { readdirSync } from "fs";
import { basename, join, resolve, sep } from "path";
import { findGitRoot } from "./git-root.js";

const REFRESH_TTL_MS = 30_000;
const MAX_FILES = 5000;
const MAX_DEPTH = 12;

/**
 * Directories that never belong in a filename search. The old shell fallback
 * listed four of these by hand; a plain recursive walk needs the whole set or
 * the 5000 entry cap is spent inside node_modules.
 */
const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".hg",
  ".svn",
  "dist",
  "build",
  "out",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".nuxt",
  ".turbo",
  ".cache",
  "coverage",
  ".pytest_cache",
  ".mypy_cache",
  ".gradle",
  ".idea",
]);

const BINARY_EXTENSIONS = new Set([
  ".png",
  ".jpg",
  ".jpeg",
  ".gif",
  ".webp",
  ".ico",
  ".bmp",
  ".tiff",
  ".mp3",
  ".mp4",
  ".wav",
  ".avi",
  ".mov",
  ".mkv",
  ".flac",
  ".ogg",
  ".zip",
  ".tar",
  ".gz",
  ".bz2",
  ".7z",
  ".rar",
  ".xz",
  ".woff",
  ".woff2",
  ".ttf",
  ".eot",
  ".otf",
  ".pdf",
  ".doc",
  ".docx",
  ".xls",
  ".xlsx",
  ".ppt",
  ".pptx",
  ".exe",
  ".dll",
  ".so",
  ".dylib",
  ".o",
  ".a",
  ".pyc",
  ".class",
  ".wasm",
]);

function isBinaryPath(filePath: string): boolean {
  const ext = filePath.lastIndexOf(".");
  if (ext === -1) return false;
  return BINARY_EXTENSIONS.has(filePath.slice(ext).toLowerCase());
}

/** Normalise to forward slashes so a Windows run and a Linux run agree. */
function toPosix(filePath: string): string {
  return sep === "/" ? filePath : filePath.split(sep).join("/");
}

/**
 * Recursively list files under `root`, relative and forward slashed.
 *
 * This replaces `find . -type f ... | head -5000` run through a shell. That
 * command was wrong on Windows, where `find` is a text search tool and not a
 * file finder, so the fallback silently produced an empty list and filename
 * search stopped working in any folder that was not a git repository.
 */
export function walkFiles(
  root: string,
  options: { limit?: number; maxDepth?: number; skipDirs?: Set<string> } = {},
): string[] {
  const limit = options.limit ?? MAX_FILES;
  const maxDepth = options.maxDepth ?? MAX_DEPTH;
  const skipDirs = options.skipDirs ?? SKIP_DIRS;
  const out: string[] = [];
  const stack: Array<{ dir: string; depth: number }> = [{ dir: root, depth: 0 }];

  while (stack.length > 0 && out.length < limit) {
    const current = stack.pop();
    if (!current) break;

    let entries: import("fs").Dirent[];
    try {
      entries = readdirSync(current.dir, { withFileTypes: true });
    } catch {
      continue; // unreadable directory, keep going with the rest
    }

    // Sorted so results are stable across runs and file systems.
    entries.sort((a, b) => a.name.localeCompare(b.name));

    for (const entry of entries) {
      if (out.length >= limit) break;

      if (entry.isDirectory()) {
        if (current.depth >= maxDepth) continue;
        if (skipDirs.has(entry.name)) continue;
        stack.push({ dir: join(current.dir, entry.name), depth: current.depth + 1 });
        continue;
      }

      if (!entry.isFile()) continue; // symlinks and sockets are not indexed

      const absolute = join(current.dir, entry.name);
      const relative = toPosix(absolute.slice(root.length + 1));
      if (isBinaryPath(relative)) continue;
      out.push(relative);
    }
  }

  return out;
}

/**
 * `git ls-files` respects ignore rules for free, so it is still preferred.
 *
 * Async on purpose: this ran as `execSync` on the render path, so every 30s
 * refresh (and the first keystroke after it) blocked the UI for as long as git
 * took. On Windows, where process creation is far more expensive, that was a
 * visible stall in the prompt. The walk fallback below stays synchronous
 * because it is pure filesystem reads with no process to wait on.
 */
function listGitFiles(gitRoot: string): Promise<string[]> {
  return new Promise<string[]>((resolvePromise, rejectPromise) => {
    execFile(
      "git",
      ["ls-files", "--cached", "--others", "--exclude-standard"],
      { cwd: gitRoot, encoding: "utf-8", maxBuffer: 10 * 1024 * 1024, timeout: 5000, windowsHide: true },
      (err, stdout) => {
        if (err) {
          // git missing or the repo is in a bad state: reject so the caller
          // falls through to the walk instead of reporting "no files".
          rejectPromise(err);
          return;
        }
        resolvePromise(
          stdout
            .split("\n")
            .map((line) => line.trim())
            .filter((line) => line.length > 0 && !isBinaryPath(line)),
        );
      },
    );
  });
}

async function collectFiles(cwd: string): Promise<string[]> {
  const gitRoot = findGitRoot(cwd);

  if (gitRoot) {
    try {
      return await listGitFiles(gitRoot);
    } catch {
      // git is missing or the repo is in a bad state: fall through to the walk
      // instead of returning "no files", which looked identical to "no matches".
    }
  }

  try {
    return walkFiles(gitRoot ?? cwd);
  } catch {
    return [];
  }
}

function scoreMatch(filePath: string, query: string): number {
  const lowerPath = filePath.toLowerCase();
  const lowerQuery = query.toLowerCase();
  if (!lowerPath.includes(lowerQuery)) return -1;

  let score = 0;
  const name = basename(filePath).toLowerCase();

  if (name === lowerQuery) score += 100;
  else if (name.startsWith(lowerQuery)) score += 60;
  else if (name.includes(lowerQuery)) score += 30;

  if (lowerPath.startsWith(lowerQuery)) score += 20;

  const idx = lowerPath.indexOf(lowerQuery);
  score -= idx * 0.1;

  score -= filePath.length * 0.05;

  return score;
}

export class FileIndex {
  private files: string[] = [];
  private cwd: string;
  private baseDir: string;
  private lastRefresh = 0;

  constructor(cwd: string) {
    this.cwd = cwd;
    this.baseDir = findGitRoot(cwd) ?? cwd;
  }

  async refresh(): Promise<void> {
    this.files = await collectFiles(this.cwd);
    this.lastRefresh = Date.now();
  }

  updateCwd(cwd: string): void {
    if (cwd !== this.cwd) {
      this.cwd = cwd;
      this.baseDir = findGitRoot(cwd) ?? cwd;
      this.lastRefresh = 0;
    }
  }

  private async ensureFresh(): Promise<void> {
    if (Date.now() - this.lastRefresh > REFRESH_TTL_MS) {
      await this.refresh();
    }
  }

  async match(query: string, maxResults = 10): Promise<string[]> {
    await this.ensureFresh();
    if (!query) return this.files.slice(0, maxResults);

    const scored: { path: string; score: number }[] = [];
    for (const f of this.files) {
      const s = scoreMatch(f, query);
      if (s >= 0) scored.push({ path: f, score: s });
    }
    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, maxResults).map((s) => s.path);
  }

  get size(): number {
    return this.files.length;
  }

  resolvePath(filePath: string): string {
    return resolve(this.baseDir, filePath);
  }
}
