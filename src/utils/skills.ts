import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ensureBundledSkills } from "../skills/materialize";
import { findGitRoot } from "./git-root";
import { slugifySkillName } from "./skill-slug";

export { slugifySkillName };

export type SkillScope = "bundled" | "user" | "project";

export interface DiscoveredSkill {
  name: string;
  description: string;
  skillMdPath: string;
  rootDir: string;
  scope: SkillScope;
}

export interface DiscoverSkillsOptions {
  /**
   * Directory holding the extracted bundled skills. `null` disables the bundled
   * layer, which tests use to keep the machine's own extraction out of the way.
   */
  bundledDir?: string | null;
  /** Override for `~/.agents/skills`, mainly for tests. */
  userSkillsDir?: string;
}

function escapeXml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function stripQuotes(s: string): string {
  const t = s.trim();
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) {
    return t.slice(1, -1).replace(/\\n/g, "\n");
  }
  return t;
}

/** Minimal YAML frontmatter key extraction for flat `key: value` and optional `|` / `>` blocks after description. */
function parseSkillFrontmatter(raw: string): { name?: string; description?: string } {
  const lines = raw.split(/\r?\n/);
  const out: { name?: string; description?: string } = {};
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nameM = line.match(/^name:\s*(.*)$/);
    if (nameM) {
      const rest = nameM[1].trim();
      out.name = stripQuotes(rest);
      continue;
    }
    const descM = line.match(/^description:\s*(.*)$/);
    if (descM) {
      const rest = descM[1].trim();
      if (rest === "|" || rest === ">" || rest === "|-" || rest === ">-") {
        i++;
        const block: string[] = [];
        while (i < lines.length) {
          const L = lines[i];
          if (L.match(/^[a-zA-Z0-9_-]+:\s/) && !/^\s/.test(L)) break;
          if (/^\s/.test(L) || (block.length > 0 && L === "")) {
            block.push(L.replace(/^\s+/, ""));
            i++;
          } else if (block.length > 0) {
            break;
          } else {
            break;
          }
        }
        i--;
        out.description = block.join("\n").trim();
      } else {
        out.description = stripQuotes(rest);
      }
    }
  }
  return out;
}

function extractFrontmatter(fileContent: string): { frontmatter: string; ok: boolean } {
  const trimmed = fileContent.trimStart();
  if (!trimmed.startsWith("---")) return { frontmatter: "", ok: false };
  const afterFirst = trimmed.slice(3).split(/\r?\n/);
  const restLines = afterFirst.slice(1);
  const end = restLines.findIndex((l) => l.trim() === "---");
  if (end < 0) return { frontmatter: "", ok: false };
  return { frontmatter: restLines.slice(0, end).join("\n"), ok: true };
}

function loadSkillFromDir(rootDir: string, scope: SkillScope): DiscoveredSkill | null {
  const skillMdPath = path.join(rootDir, "SKILL.md");
  try {
    if (!fs.existsSync(skillMdPath) || !fs.statSync(skillMdPath).isFile()) return null;
    const content = fs.readFileSync(skillMdPath, "utf-8");
    const { frontmatter, ok } = extractFrontmatter(content);
    if (!ok) return null;
    const meta = parseSkillFrontmatter(frontmatter);
    const name = meta.name?.trim();
    const description = meta.description?.trim();
    if (!name || !description) return null;
    return {
      name,
      description,
      skillMdPath: path.resolve(skillMdPath),
      rootDir: path.resolve(rootDir),
      scope,
    };
  } catch {
    return null;
  }
}

function listSkillDirectories(skillsRoot: string): string[] {
  try {
    if (!fs.existsSync(skillsRoot) || !fs.statSync(skillsRoot).isDirectory()) return [];
    const entries = fs.readdirSync(skillsRoot, { withFileTypes: true });
    const dirs: string[] = [];
    for (const e of entries) {
      if (!e.isDirectory()) continue;
      if (e.name.startsWith(".")) continue;
      dirs.push(path.join(skillsRoot, e.name));
    }
    return dirs.sort();
  } catch {
    return [];
  }
}

function listProjectSkillRoots(projectRoot: string): string[] {
  const start = path.resolve(projectRoot);
  const gitRoot = findGitRoot(start);
  const roots: string[] = [];
  let current = start;

  while (true) {
    roots.push(path.join(current, ".agents", "skills"));
    if (gitRoot ? current === gitRoot : path.dirname(current) === current) {
      break;
    }
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  return roots.reverse();
}

/**
 * Discover Agent Skills from three layers, lowest precedence first:
 *
 *   1. bundled   the skills shipped inside the CLI (extracted on first run)
 *   2. user      ~/.agents/skills
 *   3. project   <projectRoot>/.agents/skills upward to the git root
 *
 * A later layer overrides an earlier one with the same frontmatter `name`, so a
 * project skill always wins over a bundled one of the same name.
 */
export function discoverSkills(projectRoot: string, options: DiscoverSkillsOptions = {}): DiscoveredSkill[] {
  const userRoot = options.userSkillsDir ?? path.join(os.homedir(), ".agents", "skills");
  const bundledDir = options.bundledDir === undefined ? ensureBundledSkills() : options.bundledDir;

  const byName = new Map<string, DiscoveredSkill>();

  if (bundledDir) {
    for (const dir of listSkillDirectories(bundledDir)) {
      const s = loadSkillFromDir(dir, "bundled");
      if (s) byName.set(s.name, s);
    }
  }

  for (const dir of listSkillDirectories(userRoot)) {
    const s = loadSkillFromDir(dir, "user");
    if (s) byName.set(s.name, s);
  }
  for (const skillsRoot of listProjectSkillRoots(projectRoot)) {
    for (const dir of listSkillDirectories(skillsRoot)) {
      const s = loadSkillFromDir(dir, "project");
      if (s) byName.set(s.name, s);
    }
  }

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const SKILLS_INSTRUCTIONS = `AGENT SKILLS (optional):
The following <available_skills> list specialized workflows. Use them when they might help the user's request — not only on exact keyword matches.
If a skill's description fits the task or could improve consistency, read that skill's instructions first using read_file with the path from <location>, then follow the SKILL.md body.
Paths inside a skill (scripts/, references/, assets/) are relative to the skill directory (the folder containing SKILL.md); prefer absolute paths in tool calls.`;

/**
 * OpenCode-style XML catalog plus activation instructions for read_file.
 * Returns null if no skills. Active skills get one extra `<active>` line and are
 * otherwise identical, so a session with nothing active produces the same
 * catalog it produced before the active set existed.
 */
export function formatSkillsForPrompt(skills: DiscoveredSkill[], activeNames: readonly string[] = []): string | null {
  if (skills.length === 0) return null;
  const active = new Set(activeNames);
  const parts = skills.map((s) => {
    const activeLine = active.has(s.name) ? "\n    <active>true</active>" : "";
    return `  <skill>\n    <name>${escapeXml(s.name)}</name>\n    <description>${escapeXml(s.description)}</description>\n    <location>${escapeXml(s.skillMdPath)}</location>${activeLine}\n  </skill>`;
  });
  return `${SKILLS_INSTRUCTIONS}\n\n<available_skills>\n${parts.join("\n")}\n</available_skills>`;
}

/** Plain-text listing for /skills slash command in the TUI. */
export function formatSkillsForChat(
  skills: DiscoveredSkill[],
  projectRoot: string,
  activeNames: readonly string[] = [],
): string {
  if (skills.length === 0) {
    return [
      "No Agent Skills found.",
      "",
      `Add skills under ${path.join(projectRoot, ".agents", "skills", "<name>", "SKILL.md")} or ~/.agents/skills/<name>/SKILL.md`,
      "Install manually or use scripts such as skills.sh; see https://agentskills.io",
    ].join("\n");
  }
  const active = new Set(activeNames);
  const activeCount = skills.filter((s) => active.has(s.name)).length;
  const counts = [
    `${skills.filter((s) => s.scope === "bundled").length} bundled`,
    `${skills.filter((s) => s.scope === "user").length} user`,
    `${skills.filter((s) => s.scope === "project").length} project`,
  ].join(", ");

  const lines = [
    `Agent Skills (${skills.length}${activeCount > 0 ? `, ${activeCount} active` : ""}) \u2014 ${counts}`,
    "",
    "/skills <name> toggles a skill \u00b7 /skill <name> injects it now",
    "",
    ...skills.map(
      (s) => `- ${s.name} [${s.scope}]${active.has(s.name) ? " [active]" : ""}\n  ${s.description}\n  ${s.skillMdPath}`,
    ),
  ];
  return lines.join("\n");
}

/**
 * Find one skill by name or slug: exact name first, then exact slug, then a
 * unique slug prefix. Returns null rather than guessing between several matches.
 */
export function resolveSkill(skills: DiscoveredSkill[], query: string): DiscoveredSkill | null {
  const trimmed = query.trim();
  if (!trimmed) return null;

  const lower = trimmed.toLowerCase();
  const exact = skills.find((s) => s.name.toLowerCase() === lower);
  if (exact) return exact;

  const slug = slugifySkillName(trimmed);
  if (!slug) return null;

  const bySlug = skills.filter((s) => slugifySkillName(s.name) === slug);
  if (bySlug.length > 0) return bySlug[0] as DiscoveredSkill;

  const byPrefix = skills.filter((s) => slugifySkillName(s.name).startsWith(slug));
  if (byPrefix.length === 1) return byPrefix[0] as DiscoveredSkill;
  return null;
}

/** SKILL.md contents without its YAML frontmatter. */
export function stripFrontmatter(raw: string): string {
  const trimmed = raw.trimStart();
  if (!trimmed.startsWith("---")) return raw.trim();
  const lines = trimmed.split(/\r?\n/);
  const end = lines.findIndex((line, index) => index > 0 && line.trim() === "---");
  if (end < 0) return raw.trim();
  return lines
    .slice(end + 1)
    .join("\n")
    .trim();
}

/** Read a skill's instruction body. Returns "" rather than throwing on a missing file. */
export function loadSkillBody(skill: DiscoveredSkill): string {
  try {
    return stripFrontmatter(fs.readFileSync(skill.skillMdPath, "utf8"));
  } catch {
    return "";
  }
}

/**
 * The user turn that injects a skill on demand, matching the desktop command
 * shape: the base directory first, then the body, so relative paths inside the
 * skill resolve against its own folder.
 */
export function buildSkillInjectionPrompt(skill: DiscoveredSkill, args = "", body?: string): string {
  const content = body ?? loadSkillBody(skill);
  const withDir = `Base directory for this skill: ${skill.rootDir}\n\n${content}`;
  const trimmedArgs = args.trim();
  return trimmedArgs ? `${withDir}\n\nArguments: ${trimmedArgs}` : withDir;
}

/**
 * System-prompt block for the skills the user has switched on. Empty string
 * when none are active, so nothing changes for sessions that never use them.
 */
export function formatActiveSkillsPromptBlock(active: DiscoveredSkill[]): string {
  const loaded = active
    .map((skill) => ({ skill, body: loadSkillBody(skill) }))
    .filter((entry) => entry.body.length > 0);
  if (loaded.length === 0) return "";

  const parts = loaded.map(
    (entry) =>
      `<skill name="${escapeXml(entry.skill.name)}" location="${escapeXml(entry.skill.skillMdPath)}">\n${entry.body}\n</skill>`,
  );
  return [
    "## Active Skills",
    "The following skills are switched on. Apply them to this conversation without being asked again.",
    "",
    ...parts,
  ].join("\n");
}
