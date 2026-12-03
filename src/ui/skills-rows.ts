import fs from "node:fs";
import { slugifySkillName } from "../utils/skill-slug";
import { type DiscoveredSkill, stripFrontmatter } from "../utils/skills";

/**
 * Rows for the `/skills` picker.
 *
 * Kept free of any opentui import so the filtering and the active markers can be
 * tested without a renderer. The modal only reads what this returns.
 */
export interface SkillRow {
  name: string;
  slug: string;
  description: string;
  scope: DiscoveredSkill["scope"];
  skillMdPath: string;
  active: boolean;
}

function toRow(skill: DiscoveredSkill, active: ReadonlySet<string>): SkillRow {
  return {
    name: skill.name,
    slug: slugifySkillName(skill.name),
    description: skill.description,
    scope: skill.scope,
    skillMdPath: skill.skillMdPath,
    active: active.has(skill.name),
  };
}

/**
 * Filter and sort the skills for the picker.
 *
 * Order is alphabetical whether or not a search is running, so toggling a row
 * with space never makes it jump out from under the cursor. Filtering is
 * separator-insensitive: `3d website` still finds `3d-website-architect`.
 * Description text is searched too, because a user often remembers what a skill
 * does rather than what it is called.
 */
export function buildSkillRows(
  skills: readonly DiscoveredSkill[],
  query: string,
  activeNames: readonly string[],
): SkillRow[] {
  const active = new Set(activeNames);
  const needle = query.trim().toLowerCase();
  const slugNeedle = needle ? slugifySkillName(needle) : "";

  const matched = needle
    ? skills.filter((skill) => {
        if (skill.name.toLowerCase().includes(needle)) return true;
        if (slugNeedle && slugifySkillName(skill.name).includes(slugNeedle)) return true;
        return skill.description.toLowerCase().includes(needle);
      })
    : skills;

  return [...matched].sort((a, b) => a.name.localeCompare(b.name)).map((skill) => toRow(skill, active));
}

/** The box the picker draws in front of a row. */
export function skillRowMarker(active: boolean): string {
  return active ? "[x]" : "[ ]";
}

/**
 * Where the cursor should land when the picker opens.
 *
 * The list is alphabetical and 251 rows long, so row 0 is whatever sorts first,
 * not what the user switched on. Opening at the top meant a selected skill sat
 * hundreds of rows below the fold and looked missing. Start on the first active
 * row instead, which scrolls it into view and makes the preview show something
 * the user recognises. Falls back to the top when nothing is on.
 */
export function firstActiveIndex(rows: readonly SkillRow[]): number {
  const index = rows.findIndex((row) => row.active);
  return index < 0 ? 0 : index;
}

/**
 * What the right pane shows for the highlighted skill.
 *
 * A full `SKILL.md` is often 300 to 400 lines. Printing it is the wall of text
 * this picker exists to replace, so the pane gets a capped preview plus an
 * honest count of what is left, and `o` hands the rest to the user's editor.
 */
export interface SkillPreview {
  lines: string[];
  totalLines: number;
  totalBytes: number;
  truncated: boolean;
}

/** Reads a skill body for the preview pane. Returns null rather than throwing. */
export function buildSkillPreview(skillMdPath: string, maxLines: number): SkillPreview | null {
  let raw: string;
  try {
    raw = fs.readFileSync(skillMdPath, "utf8");
  } catch {
    return null;
  }

  const body = stripFrontmatter(raw).replace(/\s+$/, "");
  if (!body) return null;

  const all = body.split(/\r?\n/);
  return {
    lines: all.slice(0, Math.max(1, maxLines)),
    totalLines: all.length,
    totalBytes: Buffer.byteLength(body, "utf8"),
    truncated: all.length > maxLines,
  };
}

/**
 * Preview lines paired with a stable React key.
 *
 * A file preview never reorders, but blank and repeated lines (`}`, `---`)
 * appear many times, so neither the array index nor the text alone identifies a
 * row. The key is the text plus which occurrence of that text it is.
 */
export function previewLineEntries(lines: string[]): { key: string; line: string }[] {
  const seen = new Map<string, number>();
  return lines.map((line) => {
    const occurrence = (seen.get(line) ?? 0) + 1;
    seen.set(line, occurrence);
    return { key: `${occurrence}:${line}`, line };
  });
}

/** Detail card printed in chat by `/skills <name>`. */
export function formatSkillDetail(row: SkillRow): string {
  return [
    `${row.name}  [${row.scope}]  ${row.active ? "on" : "off"}`,
    "",
    row.description,
    "",
    row.skillMdPath,
    "",
    "space toggles it in the picker \u00b7 /skills <name> toggles it from chat",
  ].join("\n");
}
