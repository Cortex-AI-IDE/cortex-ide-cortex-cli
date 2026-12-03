import { describe, expect, it } from "vitest";
import {
  composeSlashMenuItems,
  filterSlashMenuItems,
  MCP_MENU_ITEM_PREFIX,
  PALETTE_CHROME_ROWS,
  paletteContentHeight,
  parseProjectCommand,
  SKILL_MENU_ITEM_PREFIX,
  SLASH_MENU_ITEMS,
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
  const compose = (query: string, active: string[] = ["design-taste-frontend"]) =>
    composeSlashMenuItems({ query, skills, active, servers });

  it("shows the switched-on skills above the commands on a bare slash", () => {
    const items = compose("");
    expect(items[0]?.id).toBe(`${SKILL_MENU_ITEM_PREFIX}design-taste-frontend`);
    expect(items[0]?.description.startsWith("on · ")).toBe(true);
    expect(items[1]?.id).toBe(SLASH_MENU_ITEMS[0]?.id);
    expect(items.filter((i) => i.id.startsWith(SKILL_MENU_ITEM_PREFIX))).toHaveLength(1);
  });

  it("shows only the commands on a bare slash when no skill is on", () => {
    expect(compose("", []).map((i) => i.id)).toEqual(SLASH_MENU_ITEMS.map((i) => i.id));
  });

  it("lists switched-on skills first when searching for skills, even if their name does not match", () => {
    const ids = compose("ski").map((i) => i.id);
    expect(ids[0]).toBe("skills");
    const skillIds = ids.filter((id) => id.startsWith(SKILL_MENU_ITEM_PREFIX));
    expect(skillIds[0]).toBe(`${SKILL_MENU_ITEM_PREFIX}design-taste-frontend`);
    expect(skillIds).toContain(`${SKILL_MENU_ITEM_PREFIX}skill-creator`);
    expect(skillIds).not.toContain(`${SKILL_MENU_ITEM_PREFIX}tdd`);
  });

  it("puts a switched-on match before other matches", () => {
    const skillIds = composeSlashMenuItems({
      query: "a",
      skills,
      active: ["css-alpha-masking"],
      servers,
    })
      .map((i) => i.id)
      .filter((id) => id.startsWith(SKILL_MENU_ITEM_PREFIX));
    // A one-letter query lists only switched-on skills.
    expect(skillIds).toEqual([`${SKILL_MENU_ITEM_PREFIX}css-alpha-masking`]);
    const longer = composeSlashMenuItems({ query: "ma", skills, active: ["css-alpha-masking"], servers })
      .map((i) => i.id)
      .filter((id) => id.startsWith(SKILL_MENU_ITEM_PREFIX));
    expect(longer[0]).toBe(`${SKILL_MENU_ITEM_PREFIX}css-alpha-masking`);
  });

  it("offers enabled MCP servers as tags, never disabled ones", () => {
    const ids = compose("mcp").map((i) => i.id);
    expect(ids[0]).toBe("mcp");
    expect(ids).toContain(`${MCP_MENU_ITEM_PREFIX}github`);
    expect(ids).not.toContain(`${MCP_MENU_ITEM_PREFIX}linear`);
    expect(compose("git").map((i) => i.id)).toContain(`${MCP_MENU_ITEM_PREFIX}github`);
  });

  it("puts a matching MCP server above matching skills", () => {
    const ids = composeSlashMenuItems({
      query: "git",
      skills: [...skills, { name: "git-guardrails", description: "Block risky git" }],
      active: [],
      servers,
    }).map((i) => i.id);
    expect(ids.indexOf(`${MCP_MENU_ITEM_PREFIX}github`)).toBeLessThan(
      ids.indexOf(`${SKILL_MENU_ITEM_PREFIX}git-guardrails`),
    );
  });
});
