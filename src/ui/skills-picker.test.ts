import { describe, expect, it } from "vitest";
import type { DiscoveredSkill } from "../utils/skills";
import { openSkillsPicker } from "./skills-picker";

function skill(name: string): DiscoveredSkill {
  return {
    name,
    description: `${name} description`,
    scope: "bundled",
    skillMdPath: `/skills/${name}/SKILL.md`,
  } as DiscoveredSkill;
}

describe("openSkillsPicker", () => {
  it("opens at the top with an empty search: skills have no ON/OFF state to jump to", () => {
    expect(openSkillsPicker([skill("tdd"), skill("code-review")])).toEqual({ query: "", index: 0 });
  });
});
