import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { flipActiveName, loadActiveSkillNames, saveActiveSkillNames, skillsStatePath, toggleSkill } from "./state";

const tempDirs: string[] = [];

function makeHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-skills-state-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("active skill state", () => {
  it("starts empty when no file exists", () => {
    expect(loadActiveSkillNames(makeHome())).toEqual([]);
  });

  it("round-trips through save and load", () => {
    const home = makeHome();
    saveActiveSkillNames(["code-review", "tdd"], home);
    expect(loadActiveSkillNames(home)).toEqual(["code-review", "tdd"]);
    expect(fs.existsSync(skillsStatePath(home))).toBe(true);
  });

  it("toggles on then off", () => {
    const home = makeHome();

    const on = toggleSkill("code-review", home);
    expect(on.nowActive).toBe(true);
    expect(on.active).toEqual(["code-review"]);

    const off = toggleSkill("code-review", home);
    expect(off.nowActive).toBe(false);
    expect(off.active).toEqual([]);
  });

  it("falls back to empty on a corrupt file instead of throwing", () => {
    const home = makeHome();
    fs.mkdirSync(path.dirname(skillsStatePath(home)), { recursive: true });
    fs.writeFileSync(skillsStatePath(home), "{not json", "utf8");

    expect(loadActiveSkillNames(home)).toEqual([]);
  });

  it("ignores non-string entries and duplicates", () => {
    const home = makeHome();
    fs.mkdirSync(path.dirname(skillsStatePath(home)), { recursive: true });
    fs.writeFileSync(skillsStatePath(home), JSON.stringify({ version: 1, active: ["a", "a", 42, null, "b"] }), "utf8");

    expect(loadActiveSkillNames(home)).toEqual(["a", "b"]);
  });

  it("drops names that no longer exist when a known set is supplied", () => {
    const home = makeHome();
    saveActiveSkillNames(["code-review", "deleted-skill"], home);

    expect(loadActiveSkillNames(home, ["code-review"])).toEqual(["code-review"]);
  });

  it("does not throw when the home directory is read-only", () => {
    if (typeof process.getuid === "function" && process.getuid() === 0) return;
    const home = makeHome();
    fs.chmodSync(home, 0o500);
    try {
      expect(() => saveActiveSkillNames(["x"], home)).not.toThrow();
    } finally {
      fs.chmodSync(home, 0o700);
    }
  });

  it("flipActiveName turns one name on and off without touching the others", () => {
    expect(flipActiveName(["a", "b"], "c")).toEqual(["a", "b", "c"]);
    expect(flipActiveName(["a", "b", "c"], "b")).toEqual(["a", "c"]);
    expect(flipActiveName([], "a")).toEqual(["a"]);
  });

  it("keeps hidden active skills when toggling from a filtered list", () => {
    // Regression: the picker called toggleSkill(name, home, visibleNames), and the
    // visible names are whatever the search matched. That pruned every active skill
    // the search was hiding, so turning one row on silently switched the rest off.
    const home = makeHome();
    saveActiveSkillNames(["code-review", "tdd", "writing-beats"], home);

    const visible = "design-taste-frontend";
    const next = flipActiveName(loadActiveSkillNames(home), visible);
    saveActiveSkillNames(next, home);

    expect(loadActiveSkillNames(home)).toEqual(["code-review", "tdd", "writing-beats", "design-taste-frontend"]);
  });

  it("keeps skills from other projects on when toggling with this folder's names", () => {
    // Desktop and other projects share this file; their skills are not found here.
    const home = makeHome();
    saveActiveSkillNames(["other-project-skill", "code-review"], home);

    const result = toggleSkill("tdd", home, ["code-review", "tdd"]);

    expect(result.nowActive).toBe(true);
    expect(result.active).toEqual(["code-review", "tdd"]);
    expect(loadActiveSkillNames(home)).toEqual(["other-project-skill", "code-review", "tdd"]);
  });
});
