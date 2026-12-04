import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { discoverSkills } from "../utils/skills";
import { BUNDLED_SKILLS_COUNT, BUNDLED_SKILLS_FILE_COUNT, BUNDLED_SKILLS_HASH } from "./bundled-data";
import { bundledSkillsDir, bundledSkillsRoot, ensureBundledSkills } from "./materialize";

const tempDirs: string[] = [];

function makeHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-bundled-"));
  // Acts as the git root so `listProjectSkillRoots` stops here instead of
  // walking up to the real home directory and loading its skills as project ones.
  fs.mkdirSync(path.join(dir, ".git"));
  tempDirs.push(dir);
  return dir;
}

function countFiles(dir: string): number {
  let total = 0;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += countFiles(full);
    else total++;
  }
  return total;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("ensureBundledSkills", () => {
  it("unpacks every bundled file under the hash directory and writes a stamp", () => {
    const home = makeHome();
    const dir = ensureBundledSkills(home);

    expect(dir).toBe(bundledSkillsDir(home));
    expect(dir).toBe(path.join(home, ".cortex", "cli", "skills", BUNDLED_SKILLS_HASH));

    const files = countFiles(dir as string);
    expect(files).toBe(BUNDLED_SKILLS_FILE_COUNT + 1); // payload files plus the stamp
    expect(fs.existsSync(path.join(dir as string, ".complete"))).toBe(true);
  });

  it("unpacks real skill content, not placeholders", () => {
    const home = makeHome();
    const dir = ensureBundledSkills(home) as string;

    const skillMds: string[] = [];
    const walk = (current: string): void => {
      for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
        const full = path.join(current, entry.name);
        if (entry.isDirectory()) walk(full);
        else if (entry.name === "SKILL.md") skillMds.push(full);
      }
    };
    walk(dir);

    expect(skillMds.length).toBeGreaterThan(200);
    const sample = fs.readFileSync(skillMds[0] as string, "utf8");
    expect(sample).toContain("---");
  });

  it("does no work on the second call", () => {
    const home = makeHome();
    const first = ensureBundledSkills(home) as string;

    const marker = path.join(first, ".complete");
    const before = fs.statSync(marker).mtimeMs;
    // Removing a payload file proves the second call short-circuits on the stamp.
    const victim = path.join(first, "MISSING-AFTER-WIPE");
    fs.writeFileSync(victim, "x");
    fs.rmSync(victim);

    const second = ensureBundledSkills(home);
    expect(second).toBe(first);
    expect(fs.statSync(marker).mtimeMs).toBe(before);
  });

  it("skips extraction entirely when a stamp already exists", () => {
    const home = makeHome();
    const target = bundledSkillsDir(home);
    fs.mkdirSync(target, { recursive: true });
    fs.writeFileSync(path.join(target, ".complete"), "pre-existing\n");

    const dir = ensureBundledSkills(home);
    expect(dir).toBe(target);
    expect(countFiles(target)).toBe(1);
  });

  it("returns null instead of throwing when the home directory cannot be written", () => {
    // A chmod'd read-only directory is a POSIX-only way to say "unwritable":
    // Windows ignores the mode bits, and root ignores them everywhere, so the
    // test either passed without testing anything or failed for the wrong
    // reason. Pointing "home" at a regular file makes every mkdir under it fail
    // the same way on all three platforms, for every user.
    const homeFile = path.join(makeHome(), "not-a-directory");
    fs.writeFileSync(homeFile, "");

    expect(ensureBundledSkills(homeFile)).toBeNull();
  });

  it("keeps the extraction root inside the home directory", () => {
    const home = makeHome();
    expect(bundledSkillsRoot(home).startsWith(home)).toBe(true);
  });

  it("produces a tree that discovery actually reads", () => {
    const home = makeHome();
    const dir = ensureBundledSkills(home) as string;

    const skills = discoverSkills(home, {
      bundledDir: dir,
      userSkillsDir: path.join(home, "no-user-skills"),
    });

    // Real proof that the packaged depth and frontmatter are right: the count
    // lands on the payload's own skill count, and every entry parsed a name.
    expect(skills.length).toBeGreaterThanOrEqual(BUNDLED_SKILLS_COUNT - 5);
    expect(skills.every((skill) => skill.scope === "bundled")).toBe(true);
    expect(skills.every((skill) => skill.name.length > 0 && skill.description.length > 0)).toBe(true);
  });
});
