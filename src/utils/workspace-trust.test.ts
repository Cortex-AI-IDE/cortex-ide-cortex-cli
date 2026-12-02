import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import {
  buildWorkspaceTrustPrompt,
  getWorkspaceTrustDecision,
  getWorkspaceTrustKey,
  getWorkspaceTrustPath,
  isRecognizedTrustAnswer,
  isShuruSandboxSupported,
  loadWorkspaceTrustStore,
  resolveWorkspaceTrustPromptAnswer,
  saveWorkspaceTrustDecision,
  WORKSPACE_TRUST_FILENAME,
} from "./workspace-trust";

let tempDirs: string[] = [];

afterEach(() => {
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
  tempDirs = [];
});

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("workspace trust settings", () => {
  it("detects Shuru support only on macOS Apple Silicon", () => {
    expect(isShuruSandboxSupported("darwin", "arm64")).toBe(true);
    expect(isShuruSandboxSupported("darwin", "x64")).toBe(false);
    expect(isShuruSandboxSupported("linux", "arm64")).toBe(false);
    expect(isShuruSandboxSupported("win32", "x64")).toBe(false);
  });

  it("only disables supported sandbox mode on explicit no answers", () => {
    expect(resolveWorkspaceTrustPromptAnswer("", true)).toEqual({ sandboxMode: "shuru", remember: true });
    expect(resolveWorkspaceTrustPromptAnswer("y", true)).toEqual({ sandboxMode: "shuru", remember: true });
    expect(resolveWorkspaceTrustPromptAnswer("typo", true)).toEqual({ sandboxMode: "shuru", remember: true });
    expect(resolveWorkspaceTrustPromptAnswer("n", true)).toEqual({ sandboxMode: "off", remember: true });
    expect(resolveWorkspaceTrustPromptAnswer("no", true)).toEqual({ sandboxMode: "off", remember: true });
    expect(resolveWorkspaceTrustPromptAnswer("s", true)).toEqual({ sandboxMode: "shuru", remember: false });
  });

  it("keeps unsupported sandbox prompt decisions in host mode", () => {
    expect(resolveWorkspaceTrustPromptAnswer("", false)).toEqual({ sandboxMode: "off", remember: true });
    expect(resolveWorkspaceTrustPromptAnswer("typo", false)).toEqual({ sandboxMode: "off", remember: true });
    expect(resolveWorkspaceTrustPromptAnswer("s", false)).toEqual({ sandboxMode: "off", remember: false });
  });

  it("treats no and quit as leaving without trusting when sandbox is unavailable", () => {
    expect(resolveWorkspaceTrustPromptAnswer("n", false)).toEqual({
      sandboxMode: "off",
      remember: false,
      quit: true,
    });
    expect(resolveWorkspaceTrustPromptAnswer("no", false)).toEqual({
      sandboxMode: "off",
      remember: false,
      quit: true,
    });
    expect(resolveWorkspaceTrustPromptAnswer("q", false)).toEqual({
      sandboxMode: "off",
      remember: false,
      quit: true,
    });
  });

  it("treats q as leaving without trusting when sandbox is available", () => {
    expect(resolveWorkspaceTrustPromptAnswer("q", true)).toEqual({
      sandboxMode: "shuru",
      remember: false,
      quit: true,
    });
    expect(resolveWorkspaceTrustPromptAnswer("quit", true)).toEqual({
      sandboxMode: "shuru",
      remember: false,
      quit: true,
    });
  });

  it("recognises only the answers the prompt lists", () => {
    expect(isRecognizedTrustAnswer("")).toBe(true);
    expect(isRecognizedTrustAnswer("Y")).toBe(true);
    expect(isRecognizedTrustAnswer(" n ")).toBe(true);
    expect(isRecognizedTrustAnswer("S")).toBe(true);
    expect(isRecognizedTrustAnswer("q")).toBe(true);
    expect(isRecognizedTrustAnswer("typo")).toBe(false);
    expect(isRecognizedTrustAnswer("yes please")).toBe(false);
  });

  it("builds a prompt that names the folder, the platform and every option", () => {
    const unavailable = buildWorkspaceTrustPrompt({
      cwd: "/home/dev/project",
      sandboxSupported: false,
      platform: "linux",
      arch: "x64",
    });
    expect(unavailable).toContain("/home/dev/project");
    expect(unavailable).toContain("Linux (x64)");
    expect(unavailable).toContain("macOS on Apple Silicon");
    expect(unavailable).toContain("same permissions as your own terminal");
    expect(unavailable).toContain("[Y] Trust this folder and remember it");
    expect(unavailable).toContain("[s] Trust it for this session only");
    expect(unavailable).toContain("[n] Do not run Cortex here, exit");
    expect(unavailable).toContain("Choice [Y/s/n]: ");

    const available = buildWorkspaceTrustPrompt({
      cwd: "C:\\work\\repo",
      sandboxSupported: true,
      platform: "win32",
      arch: "arm64",
    });
    expect(available).toContain("C:\\work\\repo");
    expect(available).toContain("Shuru microVM");
    expect(available).toContain("[n] Run on the host and remember it");
    expect(available).toContain("[q] Quit without starting Cortex");
    expect(available).toContain("Choice [Y/n/s/q]: ");
    expect(available).not.toContain("not available on");
  });

  it("stores sandbox decisions by canonical workspace path", () => {
    const homeDir = createTempDir("cortex-trust-home-");
    const workspace = createTempDir("cortex-trust-workspace-");
    const trustPath = getWorkspaceTrustPath(homeDir);

    saveWorkspaceTrustDecision(workspace, "shuru", trustPath);

    expect(getWorkspaceTrustDecision(workspace, trustPath)).toBe("shuru");
    expect(loadWorkspaceTrustStore(trustPath).workspaces[getWorkspaceTrustKey(workspace)]?.sandboxMode).toBe("shuru");
    expect(path.basename(trustPath)).toBe(WORKSPACE_TRUST_FILENAME);
  });

  it("preserves existing entries when saving another workspace", () => {
    const homeDir = createTempDir("cortex-trust-home-");
    const firstWorkspace = createTempDir("cortex-trust-first-");
    const secondWorkspace = createTempDir("cortex-trust-second-");
    const trustPath = getWorkspaceTrustPath(homeDir);

    saveWorkspaceTrustDecision(firstWorkspace, "shuru", trustPath);
    saveWorkspaceTrustDecision(secondWorkspace, "off", trustPath);

    expect(getWorkspaceTrustDecision(firstWorkspace, trustPath)).toBe("shuru");
    expect(getWorkspaceTrustDecision(secondWorkspace, trustPath)).toBe("off");
  });

  it("ignores malformed files and entries", () => {
    const homeDir = createTempDir("cortex-trust-home-");
    const workspace = createTempDir("cortex-trust-workspace-");
    const trustPath = getWorkspaceTrustPath(homeDir);
    fs.mkdirSync(path.dirname(trustPath), { recursive: true });
    fs.writeFileSync(
      trustPath,
      JSON.stringify({
        workspaces: {
          [getWorkspaceTrustKey(workspace)]: { sandboxMode: "invalid" },
        },
      }),
    );

    expect(getWorkspaceTrustDecision(workspace, trustPath)).toBeNull();
    expect(loadWorkspaceTrustStore(path.join(homeDir, ".cortex/cli", "broken.json"))).toEqual({
      version: 1,
      workspaces: {},
    });
  });
});
