import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { ensureBundledSkills } from "../skills/materialize";
import { findGitRoot } from "./git-root";
import { rankForPrompt } from "./skill-rank";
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

function isDir(value: string): boolean {
  try {
    return fs.statSync(value).isDirectory();
  } catch {
    return false;
  }
}

/**
 * The same roots Cortex Desktop scans: ~/.claude/skills first, every other
 * ~/.<tool>/skills (including ~/.agents/skills), then ~/.cortex/skills last
 * so a Cortex-specific skill can override one with the same name.
 */
function vendorSkillRoots(base: string, includeCortex = true): string[] {
  const roots: string[] = [];
  const claude = path.join(base, ".claude", "skills");
  if (isDir(claude)) roots.push(claude);
  try {
    for (const entry of fs.readdirSync(base, { withFileTypes: true })) {
      if (!entry.isDirectory() || !entry.name.startsWith(".") || entry.name === ".cortex") continue;
      const dir = path.join(base, entry.name, "skills");
      if (isDir(dir)) roots.push(dir);
    }
  } catch {
    /* an unreadable home is not fatal */
  }
  if (includeCortex) {
    const cortex = path.join(base, ".cortex", "skills");
    if (isDir(cortex)) roots.push(cortex);
  }
  return [...new Set(roots)];
}

function listProjectSkillRoots(projectRoot: string): string[] {
  const start = path.resolve(projectRoot);
  const gitRoot = findGitRoot(start);
  const levels: string[] = [];
  let current = start;

  while (true) {
    levels.push(current);
    if (gitRoot ? current === gitRoot : path.dirname(current) === current) break;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }

  // Parents first so the nearest project wins by loading last.
  const roots: string[] = [];
  for (const level of levels.reverse()) {
    for (const root of vendorSkillRoots(level, level === start)) roots.push(root);
  }
  return [...new Set(roots)];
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
  const bundledDir = options.bundledDir === undefined ? ensureBundledSkills() : options.bundledDir;

  const byName = new Map<string, DiscoveredSkill>();

  if (bundledDir) {
    for (const dir of listSkillDirectories(bundledDir)) {
      const s = loadSkillFromDir(dir, "bundled");
      if (s) byName.set(s.name, s);
    }
  }

  const userRoots = options.userSkillsDir ? [options.userSkillsDir] : vendorSkillRoots(os.homedir());
  for (const root of userRoots) {
    for (const dir of listSkillDirectories(root)) {
      const s = loadSkillFromDir(dir, "user");
      if (s) byName.set(s.name, s);
    }
  }
  for (const skillsRoot of listProjectSkillRoots(projectRoot)) {
    for (const dir of listSkillDirectories(skillsRoot)) {
      const s = loadSkillFromDir(dir, "project");
      if (s) byName.set(s.name, s);
    }
  }

  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

const SKILLS_INSTRUCTIONS = `## Skills available on demand
Proven working methods you can load with the \`skill\` tool. When the current task matches one, call \`skill\` with its name FIRST and follow the returned instructions, do not wing a task a skill covers.
The tool also returns the skill's folder, where its references/, templates/ and scripts/ live, so read those when a step calls for detail.`;

/**
 * Above this many inactive skills the router stops describing all of them.
 * 248 skills x ~160 chars is ~8k tokens on every single request, which is what
 * this whole block exists to avoid.
 */
export const SKILL_DESCRIPTION_LIMIT = 40;

/** How many descriptions to pay for once past the limit. */
export const SKILL_ROUTER_TOP_K = 30;

const MAX_DESCRIPTION_CHARS = 160;

function oneLineDescription(skill: DiscoveredSkill): string {
  const flat = (skill.description ?? "").replace(/\s+/g, " ").trim();
  if (flat.length <= MAX_DESCRIPTION_CHARS) return flat;
  return `${flat.slice(0, MAX_DESCRIPTION_CHARS - 3)}...`;
}

function renderDescribed(skills: readonly DiscoveredSkill[]): string {
  const parts = skills.map(
    (s) =>
      `  <skill>\n    <name>${escapeXml(s.name)}</name>\n    <description>${escapeXml(oneLineDescription(s))}</description>\n  </skill>`,
  );
  return `<available_skills>\n${parts.join("\n")}\n</available_skills>`;
}

/**
 * The skill router: a compact, selective catalogue rather than a dump.
 *
 * Shape copied from Cortex Desktop (`get_skill_router_block`, agent_bridge.py):
 *
 * - Switched-on skills are excluded. Their full bodies are already in the
 *   system prompt under "Active Skills", so listing them again is a waste.
 * - Up to 40 inactive skills: every one gets a name and a one-line description.
 * - Past 40: the request is ranked against the library, the top 30 keep their
 *   descriptions, and everything else stays reachable as a bare name. A bare
 *   list of 248 names is not a router, the model cannot tell `brandkit` from
 *   `gpt-taste` without opening each, so it skips the block entirely.
 * - With no query to rank against, it degrades to names only, which is still
 *   far cheaper than the old full catalogue and never hides a skill.
 *
 * Returns null when every skill is already active, because then there is
 * nothing to load and no block is worth spending tokens on.
 */
export function formatSkillsForPrompt(
  skills: DiscoveredSkill[],
  activeNames: readonly string[] = [],
  query = "",
): string | null {
  if (skills.length === 0) return null;

  const active = new Set(activeNames);
  const inactive = skills.filter((s) => !active.has(s.name));
  if (inactive.length === 0) return null;

  let described: DiscoveredSkill[];
  let namesOnly: string[];

  if (inactive.length <= SKILL_DESCRIPTION_LIMIT) {
    described = inactive;
    namesOnly = [];
  } else {
    const ranked = query ? rankForPrompt(inactive, query, SKILL_ROUTER_TOP_K) : [];
    const rankedNames = new Set(ranked.map((s) => s.name));
    described = ranked;
    namesOnly = inactive.filter((s) => !rankedNames.has(s.name)).map((s) => s.name);
  }

  const sections = [SKILLS_INSTRUCTIONS];
  if (described.length > 0) {
    sections.push(renderDescribed(described));
  }
  if (namesOnly.length > 0) {
    sections.push(
      `Also installed (names only, call \`skill\` with one to read what it does):\n${namesOnly.join(", ")}`,
    );
  }
  return sections.join("\n\n");
}

/**
 * Skills that fit this request, for the turn context rather than the system
 * prompt. Past SKILL_DESCRIPTION_LIMIT inactive skills the system prompt lists
 * names only (so it stays the same every turn and the provider can cache it);
 * this block gives the top matches their descriptions for this one request.
 * Null when the system prompt already describes every skill, or there is
 * nothing to rank against.
 */
export function formatSkillSuggestions(
  skills: DiscoveredSkill[],
  activeNames: readonly string[],
  query: string,
): string | null {
  if (!query.trim()) return null;
  const active = new Set(activeNames);
  const inactive = skills.filter((s) => !active.has(s.name));
  if (inactive.length <= SKILL_DESCRIPTION_LIMIT) return null;
  const ranked = rankForPrompt(inactive, query, SKILL_ROUTER_TOP_K);
  if (ranked.length === 0) return null;
  return `Skills that may fit this request (call \`skill\` with a name to load it):\n${renderDescribed(ranked)}`;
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

/** A switched-on skill at most this long is inlined in full. */
export const ACTIVE_SKILL_INLINE_MAX_CHARS = 4_000;
/** Inlined switched-on skills share this budget; the rest are listed and loaded on demand. */
export const ACTIVE_SKILLS_INLINE_BUDGET_CHARS = 12_000;

export interface ActiveSkillsPlan {
  /** Short skills whose whole body goes in the system prompt. */
  inlined: { skill: DiscoveredSkill; body: string }[];
  /** Long skills: name and description only; the model loads them with `skill` before use. */
  listed: DiscoveredSkill[];
}

/**
 * Which switched-on skills go in the system prompt whole, and which are only
 * listed. Inlining every body made the prompt 200k+ characters with 25 skills
 * on, sent with every message. Short skills are cheap and stay inlined,
 * shortest first, up to a shared budget. The split depends only on the files,
 * so the prompt stays identical across turns (provider prompt caching) and the
 * `skill` tool can tell which skills it must still load.
 */
export function planActiveSkills(active: DiscoveredSkill[]): ActiveSkillsPlan {
  const loaded = active
    .map((skill) => ({ skill, body: loadSkillBody(skill) }))
    .filter((entry) => entry.body.length > 0);
  const inlineNames = new Set<string>();
  let used = 0;
  for (const entry of [...loaded].sort(
    (a, b) => a.body.length - b.body.length || a.skill.name.localeCompare(b.skill.name),
  )) {
    if (entry.body.length > ACTIVE_SKILL_INLINE_MAX_CHARS) break;
    if (used + entry.body.length > ACTIVE_SKILLS_INLINE_BUDGET_CHARS) break;
    used += entry.body.length;
    inlineNames.add(entry.skill.name);
  }
  return {
    inlined: loaded.filter((entry) => inlineNames.has(entry.skill.name)),
    listed: loaded.filter((entry) => !inlineNames.has(entry.skill.name)).map((entry) => entry.skill),
  };
}

/**
 * System-prompt block for the skills the user has switched on. Empty string
 * when none are active, so nothing changes for sessions that never use them.
 * Short skills appear in full; long ones as name, description and location,
 * with the instruction to load each one before work it covers.
 */
export function formatActiveSkillsPromptBlock(active: DiscoveredSkill[]): string {
  const { inlined, listed } = planActiveSkills(active);
  if (inlined.length === 0 && listed.length === 0) return "";

  const lines = [
    "## Active Skills",
    "The following skills are switched on. Apply them to this conversation without being asked again.",
  ];
  if (inlined.length > 0) {
    lines.push(
      "",
      ...inlined.map(
        (entry) =>
          `<skill name="${escapeXml(entry.skill.name)}" location="${escapeXml(entry.skill.skillMdPath)}">\n${entry.body}\n</skill>`,
      ),
    );
  }
  if (listed.length > 0) {
    lines.push(
      "",
      "These switched-on skills are long, so their instructions are not repeated here. Before you start work one of them covers, call `skill` with its name once, then follow it for the rest of that task:",
      ...listed.map(
        (skill) =>
          `<skill name="${escapeXml(skill.name)}" location="${escapeXml(skill.skillMdPath)}">${escapeXml(oneLineDescription(skill))}</skill>`,
      ),
    );
  }
  return lines.join("\n");
}
