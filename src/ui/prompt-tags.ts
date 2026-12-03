import { buildSkillInjectionPrompt, type DiscoveredSkill, loadSkillBody, resolveSkill } from "../utils/skills";

/**
 * Skill and MCP tags typed at the start of a prompt.
 *
 * Choosing a skill or an MCP server in the "/" menu puts a tag such as
 * `/skill:tdd` or `/mcp:github` in the prompt instead of sending anything, so
 * the user can add more tags and then type the message. On Enter the leading
 * tags are taken off and the message goes out with those skills and servers
 * attached, for that one message. A skill switched on in /skills already goes
 * with every message, so tagging it adds nothing.
 */

export const SKILL_TAG_PREFIX = "/skill:";
export const MCP_TAG_PREFIX = "/mcp:";

export function skillTag(name: string): string {
  return `${SKILL_TAG_PREFIX}${name}`;
}

export function mcpTag(id: string): string {
  return `${MCP_TAG_PREFIX}${id}`;
}

const TAG_RE = /^\/(skill|mcp):(\S+)$/;

export interface PromptTags {
  skills: string[];
  mcp: string[];
  message: string;
}

/** The input with `tag` added after the tags already there, ending in one space. */
export function appendTag(current: string, tag: string): string {
  const tokens = current.trim().split(/\s+/).filter(Boolean);
  if (!tokens.includes(tag)) tokens.push(tag);
  return `${tokens.join(" ")} `;
}

/**
 * The tags at the start of the input, ending in one space, or "" when it does
 * not start with one. The "/" that opened the menu also lands in the input, so
 * menu code keeps this prefix rather than the raw text.
 */
export function tagPrefix(text: string): string {
  const tokens: string[] = [];
  for (const token of text.trim().split(/\s+/)) {
    if (!TAG_RE.test(token)) break;
    tokens.push(token);
  }
  return tokens.length ? `${tokens.join(" ")} ` : "";
}

/** True while the input holds only tags, so "/" may open the menu for another one. */
export function isTagsOnly(text: string): boolean {
  const tokens = text.trim().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && tokens.every((token) => TAG_RE.test(token));
}

/** Leading tags and the message after them, or null when the text does not start with a tag. */
export function parsePromptTags(text: string): PromptTags | null {
  const skills: string[] = [];
  const mcp: string[] = [];
  let rest = text.trimStart();
  for (;;) {
    const match = /^(\S+)(\s+|$)/.exec(rest);
    const tag = match ? TAG_RE.exec(match[1] as string) : null;
    if (!match || !tag) break;
    const [, kind, name] = tag as unknown as [string, "skill" | "mcp", string];
    const list = kind === "skill" ? skills : mcp;
    if (!list.includes(name)) list.push(name);
    rest = rest.slice(match[0].length);
  }
  if (skills.length === 0 && mcp.length === 0) return null;
  return { skills, mcp, message: rest.trim() };
}

export type TaggedPrompt = { ok: true; text: string } | { ok: false; error: string };

/**
 * What the model receives for a tagged message: each tagged skill's body
 * (skipping ones already switched on), a line per MCP server worded so the MCP
 * loader brings that server's tools in up front, then the message.
 */
export function buildTaggedPrompt(options: {
  tags: PromptTags;
  skills: DiscoveredSkill[];
  activeNames: readonly string[];
  mcpIds: readonly string[];
  loadBody?: (skill: DiscoveredSkill) => string;
}): TaggedPrompt {
  const { tags, skills, activeNames, mcpIds, loadBody = loadSkillBody } = options;
  if (!tags.message.trim()) return { ok: false, error: "Type your message after the tags, then press Enter." };

  const parts: string[] = [];
  for (const name of tags.skills) {
    const skill = resolveSkill(skills, name);
    if (!skill) return { ok: false, error: `No skill named "${name}". Run /skills to see them.` };
    if (activeNames.includes(skill.name)) continue;
    parts.push(buildSkillInjectionPrompt(skill, "", loadBody(skill)));
  }
  for (const id of tags.mcp) {
    if (!mcpIds.includes(id)) return { ok: false, error: `No enabled MCP server named "${id}". Run /mcp to see them.` };
    // Tool names carry the id with the same characters replaced (mcp/runtime.ts).
    parts.push(`Use the ${id.replace(/[^a-zA-Z0-9_-]/g, "_")} MCP server for this request.`);
  }
  parts.push(tags.message.trim());
  return { ok: true, text: parts.join("\n\n") };
}
