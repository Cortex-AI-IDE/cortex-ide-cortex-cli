import { slugifySkillName } from "../utils/skill-slug";

export interface SlashMenuItem {
  id: string;
  label: string;
  description: string;
  aliases?: string[];
}

export const SLASH_MENU_ITEMS: SlashMenuItem[] = [
  { id: "exit", label: "exit", description: "Quit the CLI" },
  { id: "help", label: "help", description: "Show available commands" },
  { id: "key", label: "key", description: "Add or change an API key", aliases: ["api-key", "apikey"] },
  { id: "provider", label: "provider", description: "Switch provider and API key", aliases: ["providers"] },
  { id: "login", label: "login", description: "Sign in to your Cortex account (voice notes)", aliases: ["signin"] },
  { id: "account", label: "account", description: "Show your Cortex account and plan" },
  { id: "logout", label: "logout", description: "Sign out of your Cortex account", aliases: ["signout"] },
  { id: "telegram", label: "telegram", description: "Telegram: pair your phone, prompts, notifications" },
  { id: "remote-control", label: "remote-control", description: "Remote control" },
  { id: "agents", label: "agents", description: "Manage custom sub-agents" },
  { id: "schedule", label: "schedule", description: "View scheduled runs" },
  { id: "mcp", label: "mcp", description: "Manage MCP servers" },
  { id: "sandbox", label: "sandbox", description: "Select shell sandbox mode" },
  { id: "models", label: "models", description: "Select a model", aliases: ["model", "mode"] },
  { id: "recaps", label: "recaps", description: "Turn session recaps on/off", aliases: ["recap", "summary"] },
  { id: "theme", label: "theme", description: "Choose a color theme", aliases: ["themes", "colors"] },
  { id: "memory", label: "memory", description: "Show project memory (MEMORY.md)", aliases: ["mem"] },
  { id: "project", label: "project", description: "Switch to another project", aliases: ["projects", "cd"] },
  { id: "new", label: "new session", description: "Start a new session" },
  { id: "clear", label: "clear", description: "Clear the current conversation" },
  { id: "compact", label: "compact", description: "Summarize older messages to free up context" },
  { id: "commit-push", label: "commit & push", description: "Commit and push" },
  { id: "commit-pr", label: "commit & pr", description: "Commit and open PR" },
  { id: "review", label: "review", description: "Review recent changes" },
  { id: "verify", label: "verify", description: "Run local verification" },
  { id: "skills", label: "skills", description: "Manage skills" },
  { id: "btw", label: "btw", description: "Ask a side question without interrupting" },
  { id: "update", label: "update", description: "Update cortex to the latest version" },
];

const PROJECT_COMMANDS = new Set(["/project", "/projects", "/cd"]);

/**
 * `/project`, `/projects` and `/cd` accept an optional path. Returns null when
 * the command is something else, "" when no path was given, else the path.
 */
export function parseProjectCommand(cmd: string): string | null {
  const trimmed = cmd.trim();
  const [head, ...rest] = trimmed.split(/\s+/);
  const token = head?.toLowerCase();
  if (!token || !PROJECT_COMMANDS.has(token)) return null;
  return rest.join(" ").trim();
}

export function filterSlashMenuItems(items: SlashMenuItem[], query: string): SlashMenuItem[] {
  const normalized = normalizeSlashSearchQuery(query);
  if (!normalized) return items;

  return items
    .map((item, index) => ({ item, index, score: scoreSlashMenuItem(item, normalized) }))
    .filter((entry) => entry.score !== Number.POSITIVE_INFINITY)
    .sort((a, b) => a.score - b.score || a.index - b.index)
    .map((entry) => entry.item);
}

function normalizeSlashSearchQuery(query: string): string {
  return query.trim().replace(/^\/+/, "").toLowerCase();
}

function scoreSlashMenuItem(item: SlashMenuItem, query: string): number {
  const commandFields = [item.id, item.label, ...(item.aliases ?? [])].flatMap(tokenizeSearchText);
  const descriptionFields = tokenizeSearchText(item.description);

  const commandScore = scoreFields(commandFields, query, 0);
  const descriptionScore = scoreFields(descriptionFields, query, 3);
  return Math.min(commandScore, descriptionScore);
}

function scoreFields(fields: string[], query: string, offset: number): number {
  for (const field of fields) {
    if (field === query || `/${field}` === query) return offset;
  }
  for (const field of fields) {
    if (field.startsWith(query) || `/${field}`.startsWith(query)) return offset + 1;
  }
  for (const field of fields) {
    if (field.includes(query) || `/${field}`.includes(query)) return offset + 2;
  }
  return Number.POSITIVE_INFINITY;
}

function tokenizeSearchText(value: string): string[] {
  const normalized = value.toLowerCase();
  const tokens = normalized.split(/[^a-z0-9]+/).filter(Boolean);
  return [normalized, ...tokens];
}

/**
 * Rows the "/" palette and the model picker draw around their list: 1 top
 * padding, 1 header, 3 for the search line (text plus its padding), 1 bottom
 * padding. It was counted as 5, so the last row was clipped by the border.
 */
export const PALETTE_CHROME_ROWS = 6;

/** Height a palette needs to show `itemCount` rows (at least one) without clipping. */
export function paletteContentHeight(itemCount: number): number {
  return Math.max(itemCount, 1) + PALETTE_CHROME_ROWS;
}

/** Skill rows in the slash menu carry this id prefix so selection can tell them apart. */
export const SKILL_MENU_ITEM_PREFIX = "skill:";

/** How many skill rows the menu shows at once; 248 rows would bury every command. */
export const SKILL_MENU_LIMIT = 20;

export interface SkillLike {
  name: string;
  description: string;
}

/**
 * Collapse to a single line and cut to `max` columns, ending with an ellipsis.
 *
 * Menu rows must never wrap: one item is one terminal line, so every string is
 * fitted before it reaches the renderer instead of relying on layout.
 */
export function fitText(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (max <= 0) return "";
  if (flat.length <= max) return flat;
  if (max === 1) return "\u2026";
  return `${flat.slice(0, max - 1)}\u2026`;
}

/** Turn discovered skills into slash-menu rows, matched by display name or slug. */
export function buildSkillMenuItems(
  skills: SkillLike[],
  query = "",
  limit: number = SKILL_MENU_LIMIT,
): SlashMenuItem[] {
  const needle = query.trim().replace(/^\/+/, "").toLowerCase();
  const slugNeedle = slugifySkillName(needle);

  const matched = needle
    ? skills.filter(
        (skill) =>
          skill.name.toLowerCase().includes(needle) ||
          (slugNeedle.length > 0 && slugifySkillName(skill.name).includes(slugNeedle)),
      )
    : skills;
  return matched.slice(0, limit).map(skillMenuItem);
}

function skillMenuItem(skill: SkillLike): SlashMenuItem {
  return {
    id: `${SKILL_MENU_ITEM_PREFIX}${slugifySkillName(skill.name)}`,
    label: `skill ${skill.name}`,
    description: fitText(skill.description, 90),
  };
}

/** MCP server rows carry this id prefix; choosing one adds an `/mcp:<id>` tag. */
export const MCP_MENU_ITEM_PREFIX = "mcp:";

export interface McpServerLike {
  id: string;
  label: string;
  enabled: boolean;
}

/**
 * Every row the "/" menu shows for `query`.
 *
 * A bare "/" shows only the commands. Skill rows are the switched-on skills
 * only (skills are switched on in /skills): searching for "skills" lists all
 * of them, any other search lists those whose name matches. Enabled MCP
 * servers appear when the query matches their id or label, or "mcp".
 */
export function composeSlashMenuItems(options: {
  query: string;
  skills: SkillLike[];
  active: readonly string[];
  servers: readonly McpServerLike[];
}): SlashMenuItem[] {
  const { skills, active, servers } = options;
  const query = options.query.trim().replace(/^\/+/, "").toLowerCase();
  if (!query) return SLASH_MENU_ITEMS;

  const activeSkills = skills.filter((skill) => active.includes(skill.name));
  let skillItems: SlashMenuItem[] = [];
  if (query.length >= SKILL_MENU_MIN_QUERY) {
    skillItems = "skills".startsWith(query)
      ? activeSkills.map(skillMenuItem)
      : buildSkillMenuItems(activeSkills, query, activeSkills.length);
  }

  const mcpItems: SlashMenuItem[] = servers
    .filter((server) => server.enabled)
    .filter(
      (server) =>
        "mcp".startsWith(query) ||
        query.startsWith("mcp") ||
        server.id.toLowerCase().includes(query) ||
        server.label.toLowerCase().includes(query),
    )
    .map((server) => ({
      id: `${MCP_MENU_ITEM_PREFIX}${server.id}`,
      label: `mcp ${server.id}`,
      description: fitText(`MCP server · ${server.label}`, 90),
    }));

  // Commands rank by score, then the few MCP servers, then switched-on skills.
  return [...filterSlashMenuItems(SLASH_MENU_ITEMS, query), ...mcpItems, ...skillItems];
}

/** Buffer to stop the slash menu from calling the scorer on an empty query. */
export const SKILL_MENU_MIN_QUERY = 2;

/**
 * `/skills` with no argument lists everything; `/skills <name>` toggles one.
 * Returns null when the text is some other command.
 */
export function parseSkillsCommand(cmd: string): { query: string | null } | null {
  const trimmed = cmd.trim();
  const [head, ...rest] = trimmed.split(/\s+/);
  if (head?.toLowerCase() !== "/skills") return null;
  const query = rest.join(" ").trim();
  return { query: query || null };
}

/**
 * `/skill <name> [args]` injects a skill into the conversation now.
 * Returns null when the text is some other command.
 */
export function parseSkillCommand(cmd: string): { query: string; args: string } | null {
  const trimmed = cmd.trim();
  const [head, ...rest] = trimmed.split(/\s+/);
  if (head?.toLowerCase() !== "/skill") return null;
  const query = rest[0] ?? "";
  const args = rest.slice(1).join(" ").trim();
  return { query, args };
}
