import * as fs from "fs";
import * as path from "path";
import { findGitRoot } from "./git-root";

/**
 * Project-local `.cortex/` layout shared with the Cortex IDE.
 *
 * The IDE creates these on `set_project_root()` so every project opens with the
 * same structure. The CLI mirrors that so a project is interchangeable between
 * the two: `.cortex/` sits next to `.git/`, one level per purpose.
 *
 *   <project>/.cortex/memory/       project memory (MEMORY.md, checkpoints)
 *   <project>/.cortex/shots/        screenshots the agent takes to check work
 *   <project>/.cortex/experiments/  one-off scripts written to verify/measure
 *
 * `.cortex/cli/` is the CLI's own state (settings, todos, db) and is created by
 * the settings/storage modules, not here.
 */

/** Resolve `<project>/.cortex`, falling back to `<cwd>/.cortex` outside a repo. */
export function getCortexRoot(cwd: string): string {
  const root = findGitRoot(cwd) ?? path.resolve(cwd);
  return path.join(root, ".cortex");
}

/** Resolve one `<project>/.cortex/<name>` subdirectory. */
export function getCortexSubdir(cwd: string, name: string): string {
  return path.join(getCortexRoot(cwd), name);
}

export function getMemoryDir(cwd: string): string {
  return getCortexSubdir(cwd, "memory");
}

export function getShotsDir(cwd: string): string {
  return getCortexSubdir(cwd, "shots");
}

export function getExperimentsDir(cwd: string): string {
  return getCortexSubdir(cwd, "experiments");
}

/**
 * Create the project's `.cortex/` scratch structure if it is missing.
 *
 * Best-effort and never throws: a read-only or half-created directory must not
 * stop a session from starting. Returns true when the directories exist.
 */
export function ensureCortexDirs(cwd: string): boolean {
  try {
    const cortexRoot = getCortexRoot(cwd);
    if (!fs.existsSync(cortexRoot)) {
      fs.mkdirSync(cortexRoot, { recursive: true, mode: 0o700 });
    }
    for (const name of ["memory", "shots", "experiments"] as const) {
      const dir = path.join(cortexRoot, name);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
      }
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * System-prompt section telling the agent where its own scratch files go.
 *
 * Without it the agent's checking work lands next to the user's files: one
 * project root held verify_dashboard.py, dash_row2_crop.png and friends.
 * Paths are always returned, even when creation failed, because the tools
 * mkdir on write anyway.
 */
export function scratchRulesSection(cwd: string): string {
  if (!cwd) return "";
  const shots = getShotsDir(cwd);
  const experiments = getExperimentsDir(cwd);
  return [
    "## Where your scratch files go",
    `- Screenshots, crops and renders you make to check your work: save them in ${shots}/`,
    `- One-off scripts you write to test, verify, measure or explore (verify_* scripts, crop/compare scripts, quick generators): put them in ${experiments}/ and run them from there.`,
    "- Never put these in the project root or the project's own folders. Only create a file there when it is part of the work the user asked for (source code, assets, docs, or tests the user asked to add to the project's test suite).",
    `- When a tool asks for a file name (e.g. a browser screenshot), give a path inside ${shots}/.`,
    "",
  ].join("\n");
}
