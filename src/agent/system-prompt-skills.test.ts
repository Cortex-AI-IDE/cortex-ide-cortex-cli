import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { saveActiveSkillNames } from "../skills/state";
import { closeDatabase } from "../storage/db";
import { pointHomeAt } from "../test/fake-home";
import { buildSystemPrompt } from "./agent";

const originalCwd = process.cwd();
let restoreHome: () => void = () => {};

function writeSkill(root: string, name: string, body: string, description = "Test skill for prompt injection"): void {
  const dir = path.join(root, ".agents", "skills", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`,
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
    // The active-skill state is saved under the temp home and read back from it.
    restoreHome = pointHomeAt(tempHome);
    closeDatabase();
    process.chdir(tempCwd);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    closeDatabase();
    restoreHome();
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 });
  });

  it("sends no skill text and no skill list, whatever the request", () => {
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");

    const prompt = buildSystemPrompt(
      tempCwd,
      "agent",
      "off",
      undefined,
      undefined,
      undefined,
      undefined,
      "follow the test steps",
    );

    expect(prompt).not.toContain("my-test-skill");
    expect(prompt).not.toContain("Skills available on demand");
    expect(prompt).not.toContain("<available_skills>");
    expect(prompt).not.toContain("Also installed");
  });

  it("leaves out a skill switched on in the old ON/OFF state too", () => {
    // skills-state.json is shared with Desktop and may still list ON skills;
    // pasting them into every request is what filled a 128K window.
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");
    saveActiveSkillNames(["my-test-skill"], tempHome);

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(prompt).not.toContain("## Active Skills");
    expect(prompt).not.toContain("Follow these test steps.");
    expect(prompt).not.toContain("my-test-skill");
  });
});
