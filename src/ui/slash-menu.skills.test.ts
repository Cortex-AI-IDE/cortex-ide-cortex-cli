import { describe, expect, it } from "vitest";
import {
  buildSkillMenuItems,
  filterSlashMenuItems,
  parseSkillCommand,
  parseSkillsCommand,
  SKILL_MENU_ITEM_PREFIX,
} from "./slash-menu";

const skills = [
  { name: "Code Review", description: "Review the diff for correctness, then clarity, then style." },
  { name: "Design Taste Frontend", description: "Anti-slop frontend design for landing pages and portfolios." },
  { name: "Test Driven Development", description: "Write the failing test first." },
];

describe("buildSkillMenuItems", () => {
  it("prefixes ids with the skill marker and slugs the display name", () => {
    const items = buildSkillMenuItems(skills, "");
    expect(items[0]?.id).toBe(`${SKILL_MENU_ITEM_PREFIX}code-review`);
    expect(items[0]?.label).toBe("skill Code Review");
    expect(SKILL_MENU_ITEM_PREFIX).toBe("skill:");
  });

  it("matches on display name and on slug", () => {
    expect(buildSkillMenuItems(skills, "design").map((item) => item.id)).toEqual(["skill:design-taste-frontend"]);
    expect(buildSkillMenuItems(skills, "test-driven").map((item) => item.id)).toEqual([
      "skill:test-driven-development",
    ]);
  });

  it("caps the rows so the command list stays usable", () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ name: `Skill ${i}`, description: "d" }));
    expect(buildSkillMenuItems(many, "", 5)).toHaveLength(5);
  });

  it("shortens long descriptions", () => {
    const long = [{ name: "X", description: "a".repeat(300) }];
    const item = buildSkillMenuItems(long, "")[0];
    expect((item?.description ?? "").length).toBeLessThanOrEqual(90);
  });

  it("survives the shared scorer alongside the built-in commands", () => {
    const rows = [...buildSkillMenuItems(skills, "review")];
    expect(filterSlashMenuItems(rows, "review")[0]?.id).toBe("skill:code-review");
  });
});

describe("parseSkillsCommand", () => {
  it("treats a bare /skills as a listing", () => {
    expect(parseSkillsCommand("/skills")).toEqual({ query: null });
    expect(parseSkillsCommand("  /skills   ")).toEqual({ query: null });
  });

  it("takes the rest of the line as the toggle target", () => {
    expect(parseSkillsCommand("/skills code review")).toEqual({ query: "code review" });
  });

  it("returns null for other commands", () => {
    expect(parseSkillsCommand("/models")).toBeNull();
    expect(parseSkillsCommand("/skillsx")).toBeNull();
  });
});

describe("parseSkillCommand", () => {
  it("splits the name from the arguments", () => {
    expect(parseSkillCommand("/skill code-review fix the parser")).toEqual({
      query: "code-review",
      args: "fix the parser",
    });
  });

  it("allows no arguments", () => {
    expect(parseSkillCommand("/skill code-review")).toEqual({ query: "code-review", args: "" });
    expect(parseSkillCommand("/skill")).toEqual({ query: "", args: "" });
  });

  it("does not claim /skills", () => {
    expect(parseSkillCommand("/skills")).toBeNull();
  });
});
