import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { closeDatabase } from "../storage/db";
import { pointHomeAt } from "../test/fake-home";
import { buildSystemPrompt, identityReminder } from "./agent";

const originalCwd = process.cwd();

describe("system prompt identity", () => {
  let tempRoot = "";
  let tempCwd = "";
  let restoreHome: () => void = () => {};

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-identity-tests-"));
    const tempHome = fs.mkdtempSync(path.join(tempRoot, "home-"));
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

  it.each(["agent", "plan", "ask"] as const)("names Cortex CLI and Pasons Group in %s mode", (mode) => {
    const prompt = buildSystemPrompt(tempCwd, mode, "off");
    expect(prompt).toContain("You are Cortex CLI");
    expect(prompt).toContain("built and maintained by Pasons Group");
    expect(prompt).toContain("Dubai");
    // Honest about the engine: the user's chosen model is named, not denied.
    expect(prompt).toContain("do not deny which model it is");
  });

  it("ends with a reminder naming the model actually in use", () => {
    const reminder = identityReminder("qwen/qwen4-max", "OpenRouter");
    expect(reminder).toContain("Pasons Group");
    expect(reminder).toContain('the model "qwen/qwen4-max" through OpenRouter');
    expect(reminder).toContain("Do not name any other model");
  });
});
