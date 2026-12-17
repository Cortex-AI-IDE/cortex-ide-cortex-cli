import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  ACTIVE_SKILLS_INLINE_BUDGET_CHARS,
  discoverSkills,
  formatActiveSkillsPromptBlock,
  planActiveSkills,
} from "../utils/skills";
import { executeSkill } from "./skill";

const tempDirs: string[] = [];

function makeRoot(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-skill-tool-"));
  tempDirs.push(dir);
  return dir;
}

function writeSkill(root: string, name: string, description: string, body: string): string {
  const dir = path.join(root, ".agents", "skills", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`,
    "utf8",
  );
  return dir;
}

/**
 * The tool discovers on every call, so tests must point both the bundled and
 * user layers somewhere empty, otherwise the machine's real skills leak in.
 */
function run(root: string, args: { name?: string }, active: string[] = []) {
  return executeSkill(args, root, active, {
    bundledDir: null,
    userSkillsDir: path.join(root, "no-user-skills"),
  });
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  process.env.CORTEX_USER_SKILLS_DIR = "";
});

describe("executeSkill", () => {
  it("returns the body and the base directory", () => {
    const root = makeRoot();
    writeSkill(root, "code-review", "Review diffs", "Always check the diff.");
    const result = run(root, { name: "code-review" });

    expect(result.success).toBe(true);
    expect(result.output).toContain("Base directory for this skill:");
    expect(result.output).toContain("Always check the diff.");
    // Frontmatter is stripped, the body is what the model follows.
    expect(result.output).not.toContain("description: Review diffs");
  });

  it("lists every skill when called with no name", () => {
    const root = makeRoot();
    writeSkill(root, "alpha", "First skill", "body");
    writeSkill(root, "beta", "Second skill", "body");
    const result = run(root, {});

    expect(result.success).toBe(true);
    expect(result.output).toContain("alpha: First skill");
    expect(result.output).toContain("beta: Second skill");
  });

  it("lists available skills when the name is unknown", () => {
    const root = makeRoot();
    writeSkill(root, "alpha", "First skill", "body");
    const result = run(root, { name: "does-not-exist" });

    expect(result.success).toBe(true);
    expect(result.output).toContain('Unknown skill "does-not-exist"');
    expect(result.output).toContain("alpha: First skill");
  });

  it("does not resend a skill that is already active", () => {
    const root = makeRoot();
    writeSkill(root, "alpha", "First skill", "SECRET BODY TEXT");
    const result = run(root, { name: "alpha" }, ["alpha"]);

    expect(result.success).toBe(true);
    expect(result.output).toContain("SKILL ALREADY ACTIVE");
    expect(result.output).toContain("Active Skills");
    // The whole point: the body must not be duplicated.
    expect(result.output).not.toContain("SECRET BODY TEXT");
  });

  it("lists reference files next to the skill", () => {
    const root = makeRoot();
    const dir = writeSkill(root, "alpha", "First skill", "See references/api.md");
    fs.mkdirSync(path.join(dir, "references"));
    fs.writeFileSync(path.join(dir, "references", "api.md"), "# api");

    const result = run(root, { name: "alpha" });
    expect(result.output).toContain("Reference files for this skill");
    expect(result.output).toContain(path.join(dir, "references", "api.md"));
  });

  it("names the skill folder when it holds support directories", () => {
    const root = makeRoot();
    const dir = writeSkill(root, "alpha", "First skill", "Use templates/viewer.html");
    fs.mkdirSync(path.join(dir, "templates"));
    fs.writeFileSync(path.join(dir, "templates", "viewer.html"), "<html></html>");

    const result = run(root, { name: "alpha" });
    expect(result.output).toContain("Skill folder");
    expect(result.output).toContain(dir);
  });

  it("resolves a spaced name against the slug", () => {
    const root = makeRoot();
    writeSkill(root, "code-review", "Review diffs", "Body text");
    const result = run(root, { name: "Code Review" });

    expect(result.success).toBe(true);
    expect(result.output).toContain("Body text");
  });

  it("reports a skill with no readable body instead of returning empty success", () => {
    const root = makeRoot();
    const dir = path.join(root, ".agents", "skills", "empty");
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, "SKILL.md"), "---\nname: empty\ndescription: Nothing\n---\n", "utf8");

    const result = run(root, { name: "empty" });
    expect(result.success).toBe(false);
    expect(result.error).toContain("no readable body");
  });

  it("loads a long switched-on skill, which the system prompt only lists", () => {
    const root = makeRoot();
    writeSkill(root, "big", "A long skill", `LONG BODY ${"x".repeat(5_000)}`);
    const result = run(root, { name: "big" }, ["big"]);

    expect(result.success).toBe(true);
    expect(result.output).not.toContain("SKILL ALREADY ACTIVE");
    expect(result.output).toContain("LONG BODY");
  });
});

describe("planActiveSkills and the Active Skills block", () => {
  const discover = (root: string) =>
    discoverSkills(root, { bundledDir: null, userSkillsDir: path.join(root, "no-user-skills") });

  it("inlines short skills and lists long ones with their description and a load instruction", () => {
    const root = makeRoot();
    writeSkill(root, "small", "A short skill", "SHORT BODY");
    writeSkill(root, "big", "A long skill", `LONG BODY ${"x".repeat(5_000)}`);
    const skills = discover(root);

    const plan = planActiveSkills(skills);
    expect(plan.inlined.map((entry) => entry.skill.name)).toEqual(["small"]);
    expect(plan.listed.map((skill) => skill.name)).toEqual(["big"]);

    const block = formatActiveSkillsPromptBlock(skills);
    expect(block).toContain("## Active Skills");
    expect(block).toContain("SHORT BODY");
    expect(block).not.toContain("LONG BODY");
    expect(block).toContain("call `skill` with its name once");
    expect(block).toContain(">A long skill</skill>");
  });

  it("keeps inlined skills within the shared budget, shortest first", () => {
    const root = makeRoot();
    for (const n of [1, 2, 3, 4]) writeSkill(root, `s${n}`, `Skill ${n}`, `${n}`.repeat(3_500));
    const plan = planActiveSkills(discover(root));
    const total = plan.inlined.reduce((sum, entry) => sum + entry.body.length, 0);

    expect(total).toBeLessThanOrEqual(ACTIVE_SKILLS_INLINE_BUDGET_CHARS);
    expect(plan.inlined).toHaveLength(3);
    expect(plan.listed).toHaveLength(1);
  });
});
