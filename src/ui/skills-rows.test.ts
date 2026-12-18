import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import type { DiscoveredSkill } from "../utils/skills";
import { buildSkillPreview, buildSkillRows, formatSkillDetail, previewLineEntries } from "./skills-rows";

function skill(
  name: string,
  description = `${name} description`,
  scope: DiscoveredSkill["scope"] = "bundled",
): DiscoveredSkill {
  return {
    name,
    description,
    scope,
    skillMdPath: `/home/u/.cortex/cli/skills/hash/${name}/SKILL.md`,
  } as DiscoveredSkill;
}

const SKILLS: DiscoveredSkill[] = [
  skill("tool-ordering"),
  skill("code-review"),
  skill("3d-website-architect"),
  skill("writing-beats", "Break the piece into beats so it reads aloud", "user"),
];

describe("buildSkillRows", () => {
  it("returns every skill in alphabetical order when the query is empty", () => {
    const rows = buildSkillRows(SKILLS, "");
    expect(rows.map((r) => r.name)).toEqual(["3d-website-architect", "code-review", "tool-ordering", "writing-beats"]);
  });

  it("filters by name substring", () => {
    const rows = buildSkillRows(SKILLS, "review");
    expect(rows.map((r) => r.name)).toEqual(["code-review"]);
  });

  it("matches across name separators so spaces find hyphenated skills", () => {
    const rows = buildSkillRows(SKILLS, "3d website");
    expect(rows.map((r) => r.name)).toEqual(["3d-website-architect"]);
  });

  it("falls back to description text when no name matches", () => {
    const rows = buildSkillRows(SKILLS, "aloud");
    expect(rows.map((r) => r.name)).toEqual(["writing-beats"]);
  });

  it("returns an empty list rather than throwing when nothing matches", () => {
    expect(buildSkillRows(SKILLS, "zzzznothing")).toEqual([]);
  });

  it("keeps the scope and path so the modal can show where a skill came from", () => {
    const rows = buildSkillRows(SKILLS, "");
    const user = rows.find((r) => r.name === "writing-beats");
    expect(user?.scope).toBe("user");
    expect(user?.skillMdPath).toContain("writing-beats/SKILL.md");
  });

  it("survives an empty skill list", () => {
    expect(buildSkillRows([], "")).toEqual([]);
  });

  it("is stable when the same query runs twice", () => {
    expect(buildSkillRows(SKILLS, "e")).toEqual(buildSkillRows(SKILLS, "e"));
  });
});

describe("formatSkillDetail", () => {
  it("names the skill, its scope and its file, and how to use it", () => {
    const row = buildSkillRows(SKILLS, "")[1];
    if (!row) throw new Error("row missing");
    const text = formatSkillDetail(row);
    expect(text).toContain("code-review");
    expect(text).toContain("bundled");
    expect(text).toContain("SKILL.md");
    expect(text).toContain("/code-review");
    expect(text).not.toMatch(/\b(on|off)\b/);
  });
});

function writeSkillFile(raw: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "skill-preview-"));
  const file = path.join(dir, "SKILL.md");
  fs.writeFileSync(file, raw, "utf8");
  return file;
}

describe("buildSkillPreview", () => {
  it("returns null when the file is not there", () => {
    expect(buildSkillPreview("/no/such/dir/SKILL.md", 12)).toBeNull();
  });

  it("drops the frontmatter so the preview starts at the body", () => {
    const file = writeSkillFile("---\nname: demo\ndescription: demo skill\n---\n# Heading\nbody line\n");
    const preview = buildSkillPreview(file, 12);
    expect(preview?.lines[0]).toBe("# Heading");
    expect(preview?.lines).not.toContain("description: demo skill");
  });

  it("caps the preview at the requested number of lines", () => {
    const body = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    const preview = buildSkillPreview(writeSkillFile(body), 12);
    expect(preview?.lines).toHaveLength(12);
    expect(preview?.lines[11]).toBe("line 11");
  });

  it("reports the real body length and marks a long body as truncated", () => {
    const body = Array.from({ length: 40 }, (_, i) => `line ${i}`).join("\n");
    const preview = buildSkillPreview(writeSkillFile(body), 12);
    expect(preview?.totalLines).toBe(40);
    expect(preview?.truncated).toBe(true);
  });

  it("does not claim truncation when the whole body fits", () => {
    const preview = buildSkillPreview(writeSkillFile("# Short\none line\n"), 12);
    expect(preview?.truncated).toBe(false);
    expect(preview?.totalLines).toBe(2);
  });

  it("reports the body size in bytes so the header can show a real weight", () => {
    const preview = buildSkillPreview(writeSkillFile("# Short\none line\n"), 12);
    expect(preview?.totalBytes).toBe(Buffer.byteLength("# Short\none line", "utf8"));
  });

  it("returns null rather than an empty box when the body is blank", () => {
    expect(buildSkillPreview(writeSkillFile("---\nname: x\n---\n"), 12)).toBeNull();
  });

  it("trims trailing blank lines so the panel does not end in empty space", () => {
    const preview = buildSkillPreview(writeSkillFile("# Title\n\nlast\n\n\n"), 12);
    expect(preview?.lines).toEqual(["# Title", "", "last"]);
  });
});

describe("previewLineEntries", () => {
  it("keeps repeated lines distinct without relying on the array index", () => {
    const entries = previewLineEntries(["# Heading", "", "}", "", "}"]);
    expect(entries.map((e) => e.line)).toEqual(["# Heading", "", "}", "", "}"]);
    expect(new Set(entries.map((e) => e.key)).size).toBe(5);
  });

  it("gives identical lines different keys and keeps the text intact", () => {
    const [first, second] = previewLineEntries(["same", "same"]);
    expect(first.key).not.toBe(second.key);
    expect(first.line).toBe("same");
    expect(second.line).toBe("same");
  });
});
