import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildSkillInjectionPrompt,
  discoverSkills,
  formatActiveSkillsPromptBlock,
  formatSkillsForChat,
  formatSkillsForPrompt,
  loadSkillBody,
  resolveSkill,
  slugifySkillName,
  stripFrontmatter,
} from "./skills";

const tempDirs: string[] = [];

/**
 * Creates an isolated project root. The `.git` marker is what stops
 * `listProjectSkillRoots` walking upwards: without it the walk escapes the temp
 * directory and picks up skills from the real home directory, which then
 * override the fixtures these tests install.
 */
function makeTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  fs.mkdirSync(path.join(dir, ".git"));
  tempDirs.push(dir);
  return dir;
}

function writeSkill(root: string, name: string, description: string, body = `# ${name}\n`): void {
  const dir = path.join(root, ".agents", "skills", name);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}`,
    "utf8",
  );
}

/** Bundled skills sit one level deep, with no `.agents` segment. */
function writeBundledSkill(root: string, dirName: string, name: string, description: string): void {
  const dir = path.join(root, dirName);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n# ${name} body\n`,
    "utf8",
  );
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

describe("discoverSkills", () => {
  it("discovers project skills from parent directories up to the git root", () => {
    const repoRoot = makeTempDir("cortex-skills-root-");
    const nested = path.join(repoRoot, "tmp", "app");
    fs.mkdirSync(nested, { recursive: true });

    writeSkill(repoRoot, "agent-browser", "Host browser smoke testing");

    const skills = discoverSkills(nested, {
      bundledDir: null,
      userSkillsDir: path.join(repoRoot, "none"),
    });
    expect(skills.map((skill) => skill.name)).toContain("agent-browser");
    expect(skills.find((skill) => skill.name === "agent-browser")?.scope).toBe("project");
  });

  it("lets nearer project skills override parent project skills", () => {
    const repoRoot = makeTempDir("cortex-skills-override-");
    const nested = path.join(repoRoot, "tmp", "app");
    fs.mkdirSync(nested, { recursive: true });

    writeSkill(repoRoot, "agent-browser", "Root browser skill");
    writeSkill(path.join(repoRoot, "tmp"), "agent-browser", "Nested browser skill");

    const skills = discoverSkills(nested, {
      bundledDir: null,
      userSkillsDir: path.join(repoRoot, "none"),
    });
    expect(skills.find((skill) => skill.name === "agent-browser")?.description).toBe("Nested browser skill");
  });

  it("reads the bundled layer with scope bundled", () => {
    const repoRoot = makeTempDir("cortex-skills-bundled-");
    const bundled = makeTempDir("cortex-skills-bundled-src-");
    writeBundledSkill(bundled, "code-review", "Code Review", "Review the diff");

    const skills = discoverSkills(repoRoot, { bundledDir: bundled, userSkillsDir: path.join(repoRoot, "none") });
    const found = skills.find((skill) => skill.name === "Code Review");
    expect(found?.scope).toBe("bundled");
  });

  it("lets a project skill override a bundled skill of the same name", () => {
    const repoRoot = makeTempDir("cortex-skills-precedence-");
    const bundled = makeTempDir("cortex-skills-precedence-src-");
    writeBundledSkill(bundled, "code-review", "code-review", "Bundled description");
    writeSkill(repoRoot, "code-review", "Project description");

    const skills = discoverSkills(repoRoot, { bundledDir: bundled, userSkillsDir: path.join(repoRoot, "none") });
    const matches = skills.filter((skill) => skill.name === "code-review");
    expect(matches).toHaveLength(1);
    expect(matches[0]?.scope).toBe("project");
    expect(matches[0]?.description).toBe("Project description");
  });

  it("lets a user skill override a bundled skill of the same name", () => {
    const repoRoot = makeTempDir("cortex-skills-user-");
    const bundled = makeTempDir("cortex-skills-user-bundled-");
    const userHome = makeTempDir("cortex-skills-user-home-");
    writeBundledSkill(bundled, "code-review", "code-review", "Bundled description");
    writeSkill(userHome, "code-review", "User description");

    const skills = discoverSkills(repoRoot, {
      bundledDir: bundled,
      userSkillsDir: path.join(userHome, ".agents", "skills"),
    });
    const found = skills.find((skill) => skill.name === "code-review");
    expect(found?.scope).toBe("user");
    expect(found?.description).toBe("User description");
  });
});

describe("resolveSkill", () => {
  const skills = [
    {
      name: "Code Review",
      description: "d",
      skillMdPath: "/a/SKILL.md",
      rootDir: "/a",
      scope: "bundled" as const,
    },
    {
      name: "Design Taste Frontend",
      description: "d",
      skillMdPath: "/b/SKILL.md",
      rootDir: "/b",
      scope: "bundled" as const,
    },
    {
      name: "Design Taste Frontend V1",
      description: "d",
      skillMdPath: "/c/SKILL.md",
      rootDir: "/c",
      scope: "bundled" as const,
    },
  ];

  it("slugifies a display name", () => {
    expect(slugifySkillName("Design Taste Frontend")).toBe("design-taste-frontend");
    expect(slugifySkillName("  Code   Review! ")).toBe("code-review");
  });

  it("matches an exact display name case-insensitively", () => {
    expect(resolveSkill(skills, "code review")?.rootDir).toBe("/a");
  });

  it("matches a slug", () => {
    expect(resolveSkill(skills, "design-taste-frontend")?.rootDir).toBe("/b");
  });

  it("returns null instead of guessing between several prefix matches", () => {
    expect(resolveSkill(skills, "design")).toBeNull();
  });

  it("returns null for an unknown name", () => {
    expect(resolveSkill(skills, "nope-not-a-skill")).toBeNull();
  });
});

describe("loadSkillBody and injection", () => {
  it("strips the frontmatter and keeps the instructions", () => {
    const root = makeTempDir("cortex-skill-body-");
    writeSkill(root, "code-review", "Review diffs", "Follow these steps.\n");
    const skill = discoverSkills(root, { bundledDir: null, userSkillsDir: path.join(root, "none") })[0];
    expect(skill).toBeDefined();

    const body = loadSkillBody(skill as NonNullable<typeof skill>);
    expect(body).toBe("Follow these steps.");
    expect(body).not.toContain("description:");
  });

  it("leaves content without frontmatter untouched", () => {
    expect(stripFrontmatter("# Just a body\n")).toBe("# Just a body");
  });

  it("prepends the base directory and appends arguments", () => {
    const root = makeTempDir("cortex-skill-inject-");
    writeSkill(root, "code-review", "Review diffs", "Body text\n");
    const skill = discoverSkills(root, { bundledDir: null, userSkillsDir: path.join(root, "none") })[0];

    const prompt = buildSkillInjectionPrompt(skill as NonNullable<typeof skill>, "src/app.ts");
    expect(prompt.startsWith(`Base directory for this skill: ${skill?.rootDir}`)).toBe(true);
    expect(prompt).toContain("Body text");
    expect(prompt).toContain("Arguments: src/app.ts");
  });
});

describe("prompt formatting", () => {
  const make = (name: string) => ({
    name,
    description: "desc",
    skillMdPath: `/x/${name}/SKILL.md`,
    rootDir: `/x/${name}`,
    scope: "bundled" as const,
  });

  it("emits a described catalogue when the library is small", () => {
    const text = formatSkillsForPrompt([make("a")]) ?? "";
    expect(text).toContain("<name>a</name>");
    expect(text).toContain("<description>desc</description>");
    expect(text).toContain("`skill`");
  });

  it("never repeats the absolute path, the tool returns the folder instead", () => {
    const text = formatSkillsForPrompt([make("a")]) ?? "";
    expect(text).not.toContain("/x/a/SKILL.md");
  });

  it("excludes active skills, whose bodies are already inlined", () => {
    const text = formatSkillsForPrompt([make("a"), make("b")], ["a"]) ?? "";
    expect(text).toContain("<name>b</name>");
    expect(text).not.toContain("<name>a</name>");
  });

  it("returns null when every skill is active, so nothing is left to route", () => {
    expect(formatSkillsForPrompt([make("a")], ["a"])).toBeNull();
  });

  it("keeps every description while the inactive set is at the limit", () => {
    const many = Array.from({ length: 40 }, (_, i) => make(`s${i}`));
    const text = formatSkillsForPrompt(many, [], "anything") ?? "";
    expect(text.match(/<description>/g)).toHaveLength(40);
    expect(text).not.toContain("Also installed");
  });

  it("switches to top-30 descriptions plus bare names past the limit", () => {
    const many = Array.from({ length: 60 }, (_, i) => ({
      ...make(`tailwind-helper-${i}`),
      description: "tailwind css layout helper",
    }));
    const text = formatSkillsForPrompt(many, [], "tailwind layout helper") ?? "";
    expect(text.match(/<description>/g)).toHaveLength(30);
    expect(text).toContain("Also installed");
    expect(text).toContain("tailwind-helper-59");
  });

  it("keeps the block cheap: under 1.5k tokens is the goal, names only is far below", () => {
    const many = Array.from({ length: 248 }, (_, i) => ({
      ...make(`skill-${i}`),
      description: "a reasonably long description that would cost real tokens every turn if repeated for all of them",
    }));
    const text = formatSkillsForPrompt(many, [], "") ?? "";
    expect(text).not.toContain("<description>");
    expect(text.length).toBeLessThan(4_000);
  });

  it("emits no active block when nothing is active", () => {
    expect(formatActiveSkillsPromptBlock([])).toBe("");
  });

  it("inlines the body of each active skill", () => {
    const root = makeTempDir("cortex-skill-active-");
    writeSkill(root, "code-review", "Review diffs", "Always check the diff.\n");
    const skill = discoverSkills(root, { bundledDir: null, userSkillsDir: path.join(root, "none") })[0];
    const block = formatActiveSkillsPromptBlock([skill as NonNullable<typeof skill>]);

    expect(block).toContain("## Active Skills");
    expect(block).toContain("Always check the diff.");
    expect(block).toContain('<skill name="code-review"');
  });

  it("counts scopes and marks the active set in the chat listing", () => {
    const listing = formatSkillsForChat([make("a"), make("b")], "/proj", ["a"]);
    expect(listing).toContain("Agent Skills (2, 1 active)");
    expect(listing).toContain("2 bundled, 0 user, 0 project");
    expect(listing).toContain("- a [bundled] [active]");
    expect(listing).toContain("- b [bundled]");
  });
});
