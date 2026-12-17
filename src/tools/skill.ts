/**
 * The `skill` tool: load one skill's instructions on demand.
 *
 * Why this exists rather than putting every body in the system prompt: 248
 * bundled skills cost about 25k characters of instructions each time. The
 * prompt carries a router instead (name plus one line), and the body enters the
 * context only when the model asks for it here. Desktop calls this progressive
 * disclosure and gates it behind a `Skill` tool of the same shape.
 *
 * Two details are copied from `_dispatch_skill` in agent_bridge.py because
 * leaving them out caused real problems there:
 *
 * - A skill the user already switched on is NOT resent. Its body is already in
 *   the system prompt under "Active Skills"; reprinting it duplicated 14,750
 *   characters and made the model think it had loaded something new.
 * - The skill's own folder is returned, so a body that says "use
 *   templates/viewer.html" or "see references/api.md" has a path to join.
 */

import * as fs from "fs";
import * as path from "path";
import type { ToolResult } from "../types/index";
import {
  type DiscoverSkillsOptions,
  discoverSkills,
  loadSkillBody,
  planActiveSkills,
  resolveSkill,
} from "../utils/skills";

/** Enough to show the shape of a references/ folder without dumping it. */
const MAX_LISTED_REFERENCES = 25;

export interface SkillArgs {
  name?: string;
}

function listSkills(cwd: string, options: DiscoverSkillsOptions): string {
  const skills = discoverSkills(cwd, options);
  if (skills.length === 0) return "No skills are installed.";
  return skills.map((skill) => `- ${skill.name}: ${skill.description}`).join("\n");
}

function listReferences(rootDir: string): string {
  const dir = path.join(rootDir, "references");
  try {
    if (!fs.statSync(dir).isDirectory()) return "";
  } catch {
    return "";
  }
  let files: string[];
  try {
    files = fs
      .readdirSync(dir)
      .filter((file) => file.endsWith(".md"))
      .sort();
  } catch {
    return "";
  }
  if (files.length === 0) return "";
  const shown = files.slice(0, MAX_LISTED_REFERENCES);
  const lines = shown.map((file) => `  - ${path.join(dir, file)}`);
  if (files.length > shown.length) {
    lines.push(`  ... and ${files.length - shown.length} more in ${dir}`);
  }
  return `\n\nReference files for this skill (read them when a step calls for detail):\n${lines.join("\n")}`;
}

/**
 * Folders beside SKILL.md that the body might point at: templates/, assets/,
 * examples/, scripts/, shared/. 100+ skills ship material outside references/,
 * so one folder line covers every kind instead of guessing names.
 */
function listSupportFolders(rootDir: string): string {
  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(rootDir, { withFileTypes: true });
  } catch {
    return "";
  }
  const folders = entries
    .filter((entry) => entry.isDirectory() && entry.name !== "__pycache__" && entry.name !== "references")
    .map((entry) => entry.name)
    .sort();
  if (folders.length === 0) return "";
  return `\n\nSkill folder (templates/, assets/, examples/, scripts/ and anything else the method mentions live under here; join this path to read them):\n  ${rootDir}`;
}

export function executeSkill(
  args: SkillArgs,
  cwd: string,
  activeNames: readonly string[] = [],
  options: DiscoverSkillsOptions = {},
): ToolResult {
  const name = (args.name ?? "").trim();
  const skills = discoverSkills(cwd, options);

  if (!name) {
    return {
      success: true,
      output: `Available skills (call skill with one of these names to load it):\n${listSkills(cwd, options)}`,
    };
  }

  const skill = resolveSkill(skills, name);
  if (!skill) {
    return {
      success: true,
      output: `Unknown skill "${name}". Available skills:\n${listSkills(cwd, options)}`,
    };
  }

  // Only short switched-on skills are in the system prompt; long ones are listed
  // there and loaded here like any other (planActiveSkills decides which is which).
  const inlinedActive =
    activeNames.includes(skill.name) &&
    planActiveSkills(skills.filter((entry) => activeNames.includes(entry.name))).inlined.some(
      (entry) => entry.skill.name === skill.name,
    );
  if (inlinedActive) {
    return {
      success: true,
      output: [
        `SKILL ALREADY ACTIVE: ${skill.name}`,
        'Its full instructions are already in your system prompt, under "Active Skills".',
        "They have NOT been repeated here on purpose, so do not treat this as a failed load and do not call skill again for this name.",
      ].join("\n"),
    };
  }

  const body = loadSkillBody(skill);
  if (!body) {
    return {
      success: false,
      error: `Skill "${skill.name}" has no readable body. Its file is ${skill.skillMdPath}`,
    };
  }

  const output = [
    `Base directory for this skill: ${skill.rootDir}`,
    "",
    body,
    listReferences(skill.rootDir),
    listSupportFolders(skill.rootDir),
  ].join("\n");

  return { success: true, output };
}
