import { describe, expect, it } from "vitest";
import {
  filterSlashMenuItems,
  PALETTE_CHROME_ROWS,
  paletteContentHeight,
  parseProjectCommand,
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
