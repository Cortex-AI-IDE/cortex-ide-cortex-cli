import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { saveActiveSkillNames } from "../skills/state";
import { closeDatabase } from "../storage/db";
import { buildSystemPrompt } from "./agent";

const originalHome = process.env.HOME;
const originalCwd = process.cwd();

function writeSkill(root: string, name: string, body: string): void {
  const dir = path.join(root, ".agents", "skills", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: Test skill for prompt injection\n---\n\n${body}\n`,
    "utf8",
  );
}

describe("system prompt skills", () => {
  let tempRoot = "";
  let tempHome = "";
  let tempCwd = "";

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-skills-prompt-"));
    tempHome = fs.mkdtempSync(path.join(tempRoot, "home-"));
    tempCwd = fs.mkdtempSync(path.join(tempRoot, "cwd-"));
    process.env.HOME = tempHome;
    vi.spyOn(os, "homedir").mockReturnValue(tempHome);
    closeDatabase();
    process.chdir(tempCwd);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    closeDatabase();
    vi.restoreAllMocks();
    process.env.HOME = originalHome;
    fs.rmSync(tempRoot, { recursive: true, force: true });
  });

  it("lists skills in the catalog without an active block when nothing is switched on", () => {
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(prompt).toContain("<available_skills>");
    expect(prompt).toContain("<name>my-test-skill</name>");
    expect(prompt).not.toContain("## Active Skills");
    expect(prompt).not.toContain("<active>true</active>");
  });

  it("inlines the body of an active skill and marks it in the catalog", () => {
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");
    saveActiveSkillNames(["my-test-skill"], tempHome);

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(prompt).toContain("## Active Skills");
    expect(prompt).toContain("Follow these test steps.");
    expect(prompt).toContain("<active>true</active>");
    // The frontmatter must not leak into the injected body.
    expect(prompt).not.toContain("description: Test skill for prompt injection");
  });

  it("ignores an active name that no longer resolves", () => {
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");
    saveActiveSkillNames(["deleted-skill"], tempHome);

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(prompt).not.toContain("## Active Skills");
  });
});
