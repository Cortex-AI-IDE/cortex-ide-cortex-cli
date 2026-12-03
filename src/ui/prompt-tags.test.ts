import { describe, expect, it } from "vitest";
import type { DiscoveredSkill } from "../utils/skills";
import { appendTag, buildTaggedPrompt, isTagsOnly, mcpTag, parsePromptTags, skillTag, tagPrefix } from "./prompt-tags";

function skill(name: string): DiscoveredSkill {
  return {
    name,
    description: `${name} description`,
    scope: "bundled",
    rootDir: `/skills/${name}`,
    skillMdPath: `/skills/${name}/SKILL.md`,
  } as DiscoveredSkill;
}

describe("tags", () => {
  it("writes skill and MCP tags", () => {
    expect(skillTag("design-taste-frontend")).toBe("/skill:design-taste-frontend");
    expect(mcpTag("github")).toBe("/mcp:github");
  });

  it("appends a tag after the tags already typed, with one space after it", () => {
    expect(appendTag("", "/skill:tdd")).toBe("/skill:tdd ");
    expect(appendTag("/skill:tdd ", "/mcp:github")).toBe("/skill:tdd /mcp:github ");
    expect(appendTag("/skill:tdd", "/mcp:github")).toBe("/skill:tdd /mcp:github ");
  });

  it("does not add the same tag twice", () => {
    expect(appendTag("/skill:tdd ", "/skill:tdd")).toBe("/skill:tdd ");
  });
});

describe("isTagsOnly", () => {
  it("is true while the input holds nothing but tags", () => {
    expect(isTagsOnly("")).toBe(false);
    expect(isTagsOnly("/skill:tdd ")).toBe(true);
    expect(isTagsOnly("/skill:tdd /mcp:github")).toBe(true);
  });

  it("is false once a message has started", () => {
    expect(isTagsOnly("/skill:tdd fix the bug")).toBe(false);
    expect(isTagsOnly("hello")).toBe(false);
  });
});

describe("tagPrefix", () => {
  it("keeps the leading tags and drops the '/' that opened the menu", () => {
    expect(tagPrefix("/skill:tdd /")).toBe("/skill:tdd ");
    expect(tagPrefix("/skill:tdd /mcp:github /gi")).toBe("/skill:tdd /mcp:github ");
  });

  it("is empty when the input does not start with a tag", () => {
    expect(tagPrefix("/")).toBe("");
    expect(tagPrefix("hello /skill:tdd")).toBe("");
  });
});

describe("parsePromptTags", () => {
  it("returns null when the text starts without a tag", () => {
    expect(parsePromptTags("fix the bug /skill:tdd")).toBeNull();
    expect(parsePromptTags("/skills")).toBeNull();
    expect(parsePromptTags("/skill tdd do it")).toBeNull();
  });

  it("splits leading tags from the message", () => {
    expect(parsePromptTags("/skill:tdd /mcp:github  list open issues")).toEqual({
      skills: ["tdd"],
      mcp: ["github"],
      message: "list open issues",
    });
  });

  it("keeps several skills in order and drops repeats", () => {
    expect(parsePromptTags("/skill:a /skill:b /skill:a go")).toEqual({ skills: ["a", "b"], mcp: [], message: "go" });
  });

  it("only reads tags at the start; later ones stay in the message", () => {
    expect(parsePromptTags("/skill:a explain /skill:b")?.message).toBe("explain /skill:b");
  });

  it("keeps the message's own line breaks", () => {
    expect(parsePromptTags("/skill:a line one\nline two")?.message).toBe("line one\nline two");
  });

  it("gives an empty message when there are only tags", () => {
    expect(parsePromptTags("/skill:a ")).toEqual({ skills: ["a"], mcp: [], message: "" });
  });
});

describe("buildTaggedPrompt", () => {
  const all = [skill("tdd"), skill("design-taste-frontend")];
  const load = (s: DiscoveredSkill) => `BODY OF ${s.name}`;

  it("puts each tagged skill's body before the message", () => {
    const result = buildTaggedPrompt({
      tags: { skills: ["tdd"], mcp: [], message: "fix the bug" },
      skills: all,
      activeNames: [],
      mcpIds: [],
      loadBody: load,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toContain("BODY OF tdd");
    expect(result.text).toContain("Base directory for this skill: /skills/tdd");
    expect(result.text.indexOf("BODY OF tdd")).toBeLessThan(result.text.indexOf("fix the bug"));
    expect(result.text.trimEnd().endsWith("fix the bug")).toBe(true);
  });

  it("does not resend a skill that is already switched on", () => {
    const result = buildTaggedPrompt({
      tags: { skills: ["design-taste-frontend", "tdd"], mcp: [], message: "build it" },
      skills: all,
      activeNames: ["design-taste-frontend"],
      mcpIds: [],
      loadBody: load,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).not.toContain("BODY OF design-taste-frontend");
    expect(result.text).toContain("BODY OF tdd");
  });

  it("asks the model to use each tagged MCP server, in words the MCP loader matches", () => {
    const result = buildTaggedPrompt({
      tags: { skills: [], mcp: ["github"], message: "list open issues" },
      skills: all,
      activeNames: [],
      mcpIds: ["github", "context7"],
      loadBody: load,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.text).toMatch(/use the github mcp server/i);
  });

  it("refuses tags with no message, so a skill is never sent on its own", () => {
    const result = buildTaggedPrompt({
      tags: { skills: ["tdd"], mcp: [], message: "  " },
      skills: all,
      activeNames: [],
      mcpIds: [],
      loadBody: load,
    });
    expect(result).toEqual({ ok: false, error: "Type your message after the tags, then press Enter." });
  });

  it("refuses a skill or server it cannot find", () => {
    const base = { skills: all, activeNames: [], mcpIds: ["github"], loadBody: load };
    expect(buildTaggedPrompt({ ...base, tags: { skills: ["nope"], mcp: [], message: "x" } })).toEqual({
      ok: false,
      error: 'No skill named "nope". Run /skills to see them.',
    });
    expect(buildTaggedPrompt({ ...base, tags: { skills: [], mcp: ["gitlab"], message: "x" } })).toEqual({
      ok: false,
      error: 'No enabled MCP server named "gitlab". Run /mcp to see them.',
    });
  });
});
