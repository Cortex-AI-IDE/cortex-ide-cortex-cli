import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadActiveSkillNames, saveActiveSkillNames, skillsStatePath, toggleSkill } from "./state";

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
});
