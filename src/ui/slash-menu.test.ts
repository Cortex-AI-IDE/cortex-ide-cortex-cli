import { describe, expect, it } from "vitest";
import {
  composeSlashMenuItems,
  filterSlashMenuItems,
  findSlashMenuCommand,
  formatSlashHelp,
  MCP_MENU_ITEM_PREFIX,
  PALETTE_CHROME_ROWS,
  paletteContentHeight,
  parseProjectCommand,
  SKILL_MENU_ITEM_PREFIX,
  SLASH_MENU_GROUPS,
  SLASH_MENU_ITEMS,
  slashMenuRowLines,
  slashMenuRows,
} from "./slash-menu";

describe("filterSlashMenuItems", () => {
  it("finds the models command when searching with the full slash command", () => {
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "/models")[0]?.id).toBe("models");
  });

  it("finds the models command from model and mode prefixes before description matches", () => {
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "model")[0]?.id).toBe("models");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "mode")[0]?.id).toBe("models");
  });

  it("still includes description matches after stronger command matches", () => {
    const ids = filterSlashMenuItems(SLASH_MENU_ITEMS, "mode").map((item) => item.id);
    expect(ids).toContain("models");
    expect(ids).toContain("sandbox");
    expect(ids.indexOf("models")).toBeLessThan(ids.indexOf("sandbox"));
  });

  it("finds the recaps command from singular aliases", () => {
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "recap")[0]?.id).toBe("recaps");
  });

  it("offers Slack beside Telegram in the remote-control group", () => {
    expect(SLASH_MENU_ITEMS.some((item) => item.id === "slack")).toBe(true);
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "/slack")[0]?.id).toBe("slack");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "slack")[0]?.id).toBe("slack");
    expect(SLASH_MENU_ITEMS.find((item) => item.id === "slack")?.group).toBe("Account & remote");
  });

  it("offers /compact to free up context", () => {
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "compact")[0]?.id).toBe("compact");
  });

  it("finds the memory command from its alias", () => {
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "mem")[0]?.id).toBe("memory");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "memory")[0]?.id).toBe("memory");
  });

  it("exposes the key and provider setup commands with their aliases", () => {
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "/key")[0]?.id).toBe("key");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "api-key")[0]?.id).toBe("key");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "apikey")[0]?.id).toBe("key");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "/provider")[0]?.id).toBe("provider");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "providers")[0]?.id).toBe("provider");
  });

  it("keeps the setup commands reachable from a plain /help search", () => {
    const ids = filterSlashMenuItems(SLASH_MENU_ITEMS, "/help").map((item) => item.id);
    expect(ids).toContain("help");
  });

  it("finds the project command from its aliases", () => {
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "/project")[0]?.id).toBe("project");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "projects")[0]?.id).toBe("project");
    expect(filterSlashMenuItems(SLASH_MENU_ITEMS, "cd")[0]?.id).toBe("project");
  });
});

describe("parseProjectCommand", () => {
  it("returns an empty target for the bare command so the picker opens", () => {
    expect(parseProjectCommand("/project")).toBe("");
    expect(parseProjectCommand("  /projects  ")).toBe("");
    expect(parseProjectCommand("/cd")).toBe("");
  });

  it("returns the path argument for every alias", () => {
    expect(parseProjectCommand("/project ~/code/other")).toBe("~/code/other");
    expect(parseProjectCommand("/cd ../sibling")).toBe("../sibling");
    expect(parseProjectCommand("/PROJECT /tmp/my repo")).toBe("/tmp/my repo");
  });

  it("ignores other slash commands", () => {
    expect(parseProjectCommand("/models")).toBeNull();
    expect(parseProjectCommand("/projectile")).toBeNull();
    expect(parseProjectCommand("hello")).toBeNull();
  });
});

describe("paletteContentHeight", () => {
  it("adds the 6 rows of chrome around the list, so the last item is not clipped", () => {
    // 1 top padding, 1 header, 3 for the search line, 1 bottom padding.
    expect(PALETTE_CHROME_ROWS).toBe(6);
    expect(paletteContentHeight(10)).toBe(16);
  });

  it("keeps room for one row when the list is empty", () => {
    expect(paletteContentHeight(0)).toBe(7);
  });
});

describe("composeSlashMenuItems", () => {
  const skills = [
    { name: "article-prompts-to-skills", description: "Convert an article" },
    { name: "css-alpha-masking", description: "Masks" },
    { name: "design-taste-frontend", description: "Anti-slop frontend" },
    { name: "skill-creator", description: "Create skills" },
    { name: "tdd", description: "Test first" },
  ];
  const servers = [
    { id: "github", label: "GitHub", enabled: true },
    { id: "linear", label: "Linear", enabled: false },
  ];
  const compose = (query: string) => composeSlashMenuItems({ query, skills, servers });
  const skillIds = (query: string) =>
    compose(query)
      .map((i) => i.id)
      .filter((id) => id.startsWith(SKILL_MENU_ITEM_PREFIX));

  it("shows only the commands on a bare slash", () => {
    expect(compose("").map((i) => i.id)).toEqual(SLASH_MENU_ITEMS.map((i) => i.id));
  });

  it("lists installed skills when searching for skills, with no ON/OFF shortlist", () => {
    const ids = compose("ski").map((i) => i.id);
    expect(ids[0]).toBe("skills");
    expect(skillIds("ski")).toEqual(skills.map((s) => `${SKILL_MENU_ITEM_PREFIX}${s.name}`));
  });

  it("finds any installed skill by its own name", () => {
    expect(skillIds("design")).toEqual([`${SKILL_MENU_ITEM_PREFIX}design-taste-frontend`]);
    expect(skillIds("css")).toEqual([`${SKILL_MENU_ITEM_PREFIX}css-alpha-masking`]);
  });

  it("offers enabled MCP servers as tags, never disabled ones, and never on a bare slash", () => {
    const ids = compose("mcp").map((i) => i.id);
    expect(ids[0]).toBe("mcp");
    expect(ids).toContain(`${MCP_MENU_ITEM_PREFIX}github`);
    expect(ids).not.toContain(`${MCP_MENU_ITEM_PREFIX}linear`);
    expect(compose("git").map((i) => i.id)).toContain(`${MCP_MENU_ITEM_PREFIX}github`);
  });
});

describe("grouped command menu", () => {
  it("puts every built-in command in a section, in section order, with help and exit last", () => {
    const groups = SLASH_MENU_ITEMS.map((item) => item.group);
    expect(groups.every((g) => g !== undefined)).toBe(true);
    // Sections are contiguous and follow SLASH_MENU_GROUPS.
    const order = groups.filter((g, i) => g !== groups[i - 1]);
    expect(order).toEqual([...SLASH_MENU_GROUPS]);
    expect(SLASH_MENU_ITEMS.slice(-2).map((i) => i.id)).toEqual(["help", "exit"]);
  });

  it("keeps related commands together", () => {
    const groupOf = (id: string) => SLASH_MENU_ITEMS.find((i) => i.id === id)?.group;
    expect(groupOf("new")).toBe(groupOf("clear"));
    expect(groupOf("commit-push")).toBe(groupOf("review"));
    expect(groupOf("models")).toBe(groupOf("provider"));
    expect(groupOf("skills")).toBe(groupOf("mcp"));
    expect(groupOf("login")).toBe(groupOf("logout"));
  });

  it("shows a heading before each section on a bare slash", () => {
    const rows = slashMenuRows(SLASH_MENU_ITEMS, "");
    const headings = rows.filter((r) => r.kind === "heading").map((r) => (r.kind === "heading" ? r.label : ""));
    expect(headings).toEqual([...SLASH_MENU_GROUPS]);
    expect(rows[0]).toEqual({ kind: "heading", label: SLASH_MENU_GROUPS[0], first: true });
    expect(rows.filter((r) => r.kind === "item")).toHaveLength(SLASH_MENU_ITEMS.length);
  });

  it("keeps each item's index into the selectable list", () => {
    const rows = slashMenuRows(SLASH_MENU_ITEMS, "");
    const items = rows.flatMap((r) => (r.kind === "item" ? [r] : []));
    expect(items.map((r) => r.index)).toEqual(SLASH_MENU_ITEMS.map((_, i) => i));
  });

  it("is a flat ranked list while searching", () => {
    const filtered = filterSlashMenuItems(SLASH_MENU_ITEMS, "mo");
    const rows = slashMenuRows(filtered, "mo");
    expect(rows.every((r) => r.kind === "item")).toBe(true);
  });

  it("counts headings and the blank line before each later section in the height", () => {
    const rows = slashMenuRows(SLASH_MENU_ITEMS, "");
    expect(slashMenuRowLines(rows)).toBe(SLASH_MENU_ITEMS.length + SLASH_MENU_GROUPS.length * 2 - 1);
    expect(slashMenuRowLines(slashMenuRows(SLASH_MENU_ITEMS.slice(0, 3), "x"))).toBe(3);
  });

  it("groups the /help text the same way", () => {
    const text = formatSlashHelp();
    expect(text.startsWith(`${SLASH_MENU_GROUPS[0]}\n`)).toBe(true);
    expect(text).toContain("\n\nCortex\n");
    expect(text.trimEnd().endsWith("/exit — Quit the CLI")).toBe(true);
  });
});

describe("findSlashMenuCommand", () => {
  it("maps every menu command typed in full to its menu row", () => {
    for (const item of SLASH_MENU_ITEMS) {
      expect(findSlashMenuCommand(`/${item.id}`)?.id).toBe(item.id);
    }
  });

  it("accepts aliases and any case, and ignores surrounding spaces", () => {
    expect(findSlashMenuCommand("  /COMPACT ")?.id).toBe("compact");
    expect(findSlashMenuCommand("/summary")?.id).toBe("recaps");
    expect(findSlashMenuCommand("/mode")?.id).toBe("models");
  });

  it("leaves text with arguments or unknown names to the other handlers", () => {
    expect(findSlashMenuCommand("/compact now please")).toBeNull();
    expect(findSlashMenuCommand("/frontend-design")).toBeNull();
    expect(findSlashMenuCommand("compact")).toBeNull();
  });
});
