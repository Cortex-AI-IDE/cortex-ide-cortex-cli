import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * The set of skills the user has switched on. It persists across restarts so an
 * activated skill keeps shaping the conversation without being re-enabled.
 *
 * Stored at `~/.cortex/skills_state.json`, shared with Cortex Desktop (the
 * same file that app has always used). The old CLI-only
 * `~/.cortex/cli/skills-state.json` is migrated on first read.
 */

export interface SkillsState {
  version: 1;
  active: string[];
}

export function skillsStatePath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, ".cortex", "skills_state.json");
}

function legacySkillsStatePath(homeDir: string): string {
  return path.join(homeDir, ".cortex", "cli", "skills-state.json");
}

function normalizeNames(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const name = entry.trim();
    if (name) seen.add(name);
  }
  return [...seen];
}

/**
 * Read the active set.
 *
 * A corrupt, missing or half-written file yields an empty set: a broken state
 * file must never block a session. When `knownNames` is supplied, names that no
 * longer resolve are dropped, so deleting a skill cannot wedge the file.
 */
export function loadActiveSkillNames(homeDir: string = os.homedir(), knownNames?: readonly string[]): string[] {
  let names: string[] = [];
  let raw: string | null = null;
  try {
    raw = fs.readFileSync(skillsStatePath(homeDir), "utf8");
  } catch {
    // First v1 run: take the old CLI-only state over to the shared file once.
    try {
      raw = fs.readFileSync(legacySkillsStatePath(homeDir), "utf8");
      const parsed: unknown = JSON.parse(raw);
      const migrated =
        parsed && typeof parsed === "object" && !Array.isArray(parsed)
          ? normalizeNames((parsed as { active?: unknown }).active)
          : normalizeNames(parsed);
      saveActiveSkillNames(migrated, homeDir);
    } catch {
      return [];
    }
  }
  try {
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      names = normalizeNames((parsed as { active?: unknown }).active);
    } else {
      names = normalizeNames(parsed);
    }
  } catch {
    return [];
  }

  if (!knownNames) return names;
  const known = new Set(knownNames);
  return names.filter((name) => known.has(name));
}

/** Write the active set. Best-effort: a read-only home is not a fatal error. */
export function saveActiveSkillNames(names: string[], homeDir: string = os.homedir()): void {
  const file = skillsStatePath(homeDir);
  const state: SkillsState = { version: 1, active: normalizeNames(names) };
  const temp = `${file}.tmp-${process.pid}-${Date.now().toString(36)}`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(temp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
    fs.renameSync(temp, file);
  } catch {
    try {
      fs.rmSync(temp, { force: true });
    } catch {
      // Nothing to clean up.
    }
  }
}

/**
 * Flip one skill on or off and persist the result.
 *
 * The whole saved set is flipped and written back; `knownNames` only narrows
 * the returned list. Names not found here belong to other projects or to
 * Desktop's skill folders and stay switched on.
 */
export function toggleSkill(
  name: string,
  homeDir: string = os.homedir(),
  knownNames?: readonly string[],
): { active: string[]; nowActive: boolean } {
  const current = loadActiveSkillNames(homeDir);
  const isActive = current.includes(name);
  const next = isActive ? current.filter((entry) => entry !== name) : [...current, name];
  saveActiveSkillNames(next, homeDir);
  const known = knownNames ? new Set(knownNames) : undefined;
  return { active: known ? next.filter((entry) => known.has(entry)) : next, nowActive: !isActive };
}

/**
 * Flip one name in an already-loaded set.
 *
 * Use this anywhere the caller already holds the active list. `toggleSkill` re-reads
 * from disk and prunes against the names it is given, which silently deletes every
 * hidden-but-active skill when that list is a filtered view.
 */
export function flipActiveName(active: readonly string[], name: string): string[] {
  return active.includes(name) ? active.filter((entry) => entry !== name) : [...active, name];
}
