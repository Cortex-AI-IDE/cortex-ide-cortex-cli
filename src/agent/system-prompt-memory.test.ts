import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getMemoryFilePath, upsertMemoryEntry } from "../memory/project-memory";
import { closeDatabase } from "../storage/db";
import { SessionStore } from "../storage/sessions";
import { pointHomeAt } from "../test/fake-home";
import { Agent, buildSystemPrompt } from "./agent";

const originalCwd = process.cwd();

describe("system prompt project memory", () => {
  let tempRoot = "";
  let tempHome = "";
  let tempCwd = "";
  let restoreHome: () => void = () => {};

  beforeEach(() => {
    // os.tmpdir() is required: a temp dir inside the repo would make
    // findGitRoot() resolve to the real project root and touch its MEMORY.md.
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-mem-tests-"));
    tempHome = fs.mkdtempSync(path.join(tempRoot, "home-"));
    tempCwd = fs.mkdtempSync(path.join(tempRoot, "cwd-"));
    restoreHome = pointHomeAt(tempHome);
    vi.spyOn(os, "homedir").mockReturnValue(tempHome);
    closeDatabase();
    process.chdir(tempCwd);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    closeDatabase();
    vi.restoreAllMocks();
    restoreHome();
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("omits the PROJECT MEMORY section when no memory file exists", () => {
    const prompt = buildSystemPrompt(tempCwd, "agent", "off");
    expect(prompt).not.toContain("PROJECT MEMORY");
  });

  it("creates the .cortex scratch directories and tells the agent about them", () => {
    expect(fs.existsSync(path.join(tempCwd, ".cortex", "shots"))).toBe(false);

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    for (const name of ["memory", "shots", "experiments"]) {
      expect(fs.statSync(path.join(tempCwd, ".cortex", name)).isDirectory()).toBe(true);
    }
    expect(prompt).toContain("Where your scratch files go");
    expect(prompt).toContain(path.join(tempCwd, ".cortex", "shots"));
    expect(prompt).toContain(path.join(tempCwd, ".cortex", "experiments"));
  });

  it("injects MEMORY.md contents into the prompt", () => {
    upsertMemoryEntry(tempCwd, "sess1", "Added the billing export feature");

    const prompt = buildSystemPrompt(tempCwd, "agent", "off");

    expect(getMemoryFilePath(tempCwd).startsWith(tempCwd)).toBe(true);
    expect(prompt).toContain("PROJECT MEMORY");
    expect(prompt).toContain("Added the billing export feature");
  });

  it("includes the previous session recap when provided", () => {
    const prompt = buildSystemPrompt(
      tempCwd,
      "agent",
      "off",
      null,
      undefined,
      undefined,
      "Fixed the parser truncation bug. Next: wire the export tests.",
    );

    expect(prompt).toContain("PREVIOUS SESSION RECAP");
    expect(prompt).toContain("Fixed the parser truncation bug.");
  });

  it("omits the recap section when there is no previous session", () => {
    const prompt = buildSystemPrompt(tempCwd, "agent", "off");
    expect(prompt).not.toContain("PREVIOUS SESSION RECAP");
  });

  it("captures the previous session recap when starting a fresh session", () => {
    const store = new SessionStore(tempCwd);
    const previous = store.createSession("grok-4.3", "agent", tempCwd);
    store.setRecap(previous.id, {
      text: "Last time: migrated the billing schema.",
      model: "grok-4.3",
      updatedAt: new Date(),
    });

    const agent = new Agent(undefined, undefined, undefined, undefined, {});

    const captured = (agent as unknown as { previousRecap: string | null }).previousRecap;
    expect(captured).toBe("Last time: migrated the billing schema.");
  });

  it("does not carry a previous recap when resuming a session", () => {
    const store = new SessionStore(tempCwd);
    const previous = store.createSession("grok-4.3", "agent", tempCwd);
    store.setRecap(previous.id, {
      text: "Should not be double-injected on resume.",
      model: "grok-4.3",
      updatedAt: new Date(),
    });

    const agent = new Agent(undefined, undefined, undefined, undefined, { session: "latest" });

    const captured = (agent as unknown as { previousRecap: string | null }).previousRecap;
    expect(captured).toBeNull();
  });

  it("starts with a null previous recap on the very first run", () => {
    const agent = new Agent(undefined, undefined, undefined, undefined, {});

    const captured = (agent as unknown as { previousRecap: string | null }).previousRecap;
    expect(captured).toBeNull();
  });
});
