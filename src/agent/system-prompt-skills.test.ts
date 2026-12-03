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
    // Both names, because os.homedir() reads USERPROFILE on Windows and HOME
    // everywhere else: saving the active-skill state under one and loading it
    // from the other is how this test failed on the Windows runner.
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

  it("describes the skills a request plausibly matches", () => {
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

    expect(prompt).toContain("## Skills available on demand");
    expect(prompt).toContain("<name>my-test-skill</name>");
    expect(prompt).not.toContain("## Active Skills");
  });

  it("falls back to names only when there is no request to rank against", () => {
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");

    // No query, and the bundled 248 are present, so nothing is worth a
    // description: the block degrades instead of describing all of them.
    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(prompt).toContain("Also installed");
    expect(prompt).toContain("my-test-skill");
    expect(prompt).not.toContain("<available_skills>");
  });

  it("inlines the body of an active skill and drops it from the router", () => {
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");
    saveActiveSkillNames(["my-test-skill"], tempHome);

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(prompt).toContain("## Active Skills");
    expect(prompt).toContain("Follow these test steps.");
    // The body is inlined above, so listing the name in the router as well
    // would be the duplication the desktop Skill tool had to remove.
    expect(prompt).not.toContain("<name>my-test-skill</name>");
    // The frontmatter must not leak into the injected body.
    expect(prompt).not.toContain("description: Test skill for prompt injection");
  });

  it("keeps descriptions for the skills the request matches once past 40 inactive", () => {
    for (let i = 0; i < 45; i += 1) {
      writeSkill(tempCwd, `filler-${i}`, "filler body", "An unrelated workflow that never matches");
    }
    writeSkill(tempCwd, "pdf-report", "report body", "Create PDF reports with reportlab");

    const prompt = buildSystemPrompt(
      tempCwd,
      "agent",
      "off",
      undefined,
      undefined,
      undefined,
      undefined,
      "make a pdf report",
    );

    // Ranked in, so it keeps its description...
    expect(prompt).toContain("<description>Create PDF reports with reportlab</description>");
    // ...while everything else stays reachable as a bare name.
    expect(prompt).toContain("Also installed");
  });

  it("ignores an active name that no longer resolves", () => {
    writeSkill(tempCwd, "my-test-skill", "Follow these test steps.");
    saveActiveSkillNames(["deleted-skill"], tempHome);

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(prompt).not.toContain("## Active Skills");
  });
});
