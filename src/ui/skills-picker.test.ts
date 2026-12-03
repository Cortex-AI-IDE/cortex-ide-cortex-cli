import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { saveActiveSkillNames } from "../skills/state";
import type { DiscoveredSkill } from "../utils/skills";
import { openSkillsPicker, toggleSkillsPickerRow } from "./skills-picker";
import { buildSkillRows } from "./skills-rows";

function skill(name: string, description = `${name} description`): DiscoveredSkill {
  return { name, description, scope: "bundled", skillMdPath: `/skills/${name}/SKILL.md` } as DiscoveredSkill;
}

// Alphabetical, so "design-taste-frontend" sorts well below row 0.
const SKILLS = [
  "3d-website-architect",
  "article-prompts-to-skills",
  "code-review",
  "css-alpha-masking",
  "design-taste-frontend",
  "design-taste-frontend-v1",
  "diagnosing-bugs",
  "tdd",
].map((name) => skill(name));

const tempDirs: string[] = [];
afterEach(() => {
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("openSkillsPicker", () => {
  it("opens on the switched-on skill, not on row 0", () => {
    const opened = openSkillsPicker(SKILLS, ["design-taste-frontend"]);
    const rows = buildSkillRows(SKILLS, opened.query, opened.active);
    expect(rows[opened.index].name).toBe("design-taste-frontend");
    expect(rows[opened.index].active).toBe(true);
  });

  it("opens on the earliest switched-on skill when several are on", () => {
    const opened = openSkillsPicker(SKILLS, ["tdd", "code-review"]);
    expect(buildSkillRows(SKILLS, "", opened.active)[opened.index].name).toBe("code-review");
  });

  it("opens at the top with an empty search when nothing is on", () => {
    expect(openSkillsPicker(SKILLS, [])).toEqual({ query: "", index: 0, active: [] });
  });
});

describe("toggleSkillsPickerRow", () => {
  it("keeps every active skill the search is hiding", () => {
    // The bug: Space re-read the state file and kept only the names the search
    // showed, so switching one row on switched every hidden active skill off.
    const active = ["design-taste-frontend", "design-taste-frontend-v1", "diagnosing-bugs"];
    const visible = buildSkillRows(SKILLS, "css", active);
    expect(visible.map((r) => r.name)).toEqual(["css-alpha-masking"]);

    const save = vi.fn();
    const result = toggleSkillsPickerRow(active, visible[0].name, save);

    expect(result.next).toEqual([...active, "css-alpha-masking"]);
    expect(save).toHaveBeenCalledOnce();
    expect(save).toHaveBeenCalledWith(result.next);
    expect(result.notice).toBe("css-alpha-masking on");
  });

  it("switches only the chosen row off", () => {
    const save = vi.fn();
    const result = toggleSkillsPickerRow(["code-review", "tdd"], "code-review", save);
    expect(result.next).toEqual(["tdd"]);
    expect(save).toHaveBeenCalledWith(["tdd"]);
    expect(result.notice).toBe("code-review off");
  });

  it("works from the list it is given and never re-reads the state file", () => {
    // Whatever is on disk, the picker's in-memory list is what gets written back.
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-picker-"));
    tempDirs.push(home);
    saveActiveSkillNames(["something-else"], home);
    vi.stubEnv("HOME", home);
    try {
      const save = vi.fn();
      const result = toggleSkillsPickerRow(["code-review"], "tdd", save);
      expect(result.next).toEqual(["code-review", "tdd"]);
      expect(save).toHaveBeenCalledWith(["code-review", "tdd"]);
    } finally {
      vi.unstubAllEnvs();
    }
  });
});
