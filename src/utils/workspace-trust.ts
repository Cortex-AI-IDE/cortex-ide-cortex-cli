import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import type { SandboxMode } from "./settings";

interface WorkspaceTrustEntry {
  sandboxMode: SandboxMode;
  updatedAt: string;
}

interface WorkspaceTrustStore {
  version: 1;
  workspaces: Record<string, WorkspaceTrustEntry>;
}

export interface WorkspaceTrustPromptDecision {
  sandboxMode: SandboxMode;
  remember: boolean;
  quit?: boolean;
}

export const WORKSPACE_TRUST_FILENAME = "workspace-trust.json";

export function isShuruSandboxSupported(platform = process.platform, arch = process.arch): boolean {
  return platform === "darwin" && arch === "arm64";
}

export function describePlatform(platform: string, arch: string): string {
  const name =
    platform === "darwin" ? "macOS" : platform === "win32" ? "Windows" : platform === "linux" ? "Linux" : platform;
  return `${name} (${arch})`;
}

export interface WorkspaceTrustPromptInput {
  cwd: string;
  sandboxSupported: boolean;
  platform?: string;
  arch?: string;
}

export function buildWorkspaceTrustPrompt(input: WorkspaceTrustPromptInput): string {
  const platform = input.platform ?? process.platform;
  const arch = input.arch ?? process.arch;
  const lines = [
    "",
    "Cortex has not been used in this folder before.",
    "",
    `  ${input.cwd}`,
    "",
    "The agent can read files, change files and run shell commands.",
    "Decide now how much access it may have in this folder.",
    "",
  ];

  if (input.sandboxSupported) {
    lines.push(
      "Sandbox mode runs those commands inside a Shuru microVM, so a",
      "repository you do not fully trust cannot read or change files",
      "outside this folder and cannot reach the network by default.",
      "It starts slower, and commands that need tools from your normal",
      "shell setup may not find them.",
    );
  } else {
    lines.push(
      `Sandbox mode is not available on ${describePlatform(platform, arch)}.`,
      "It currently requires macOS on Apple Silicon.",
      "So everything the agent does runs directly on this machine, with",
      "the same files and the same permissions as your own terminal.",
    );
  }

  lines.push("", "The answer is saved for this folder only. Other folders ask again.", "");

  if (input.sandboxSupported) {
    lines.push(
      "  [Y] Sandbox this folder and remember it        (default)",
      "  [n] Run on the host and remember it",
      "  [s] Sandbox for this session only, ask again next time",
      "  [q] Quit without starting Cortex",
      "",
      "Choice [Y/n/s/q]: ",
    );
  } else {
    lines.push(
      "  [Y] Trust this folder and remember it          (default)",
      "  [s] Trust it for this session only, ask again next time",
      "  [n] Do not run Cortex here, exit",
      "",
      "Choice [Y/s/n]: ",
    );
  }

  return lines.join("\n");
}

const SESSION_ANSWERS = new Set(["s", "session", "once"]);
const QUIT_ANSWERS = new Set(["q", "quit", "exit"]);
const HOST_ANSWERS = new Set(["n", "no"]);
const TRUST_ANSWERS = new Set(["", "y", "yes"]);

export function isRecognizedTrustAnswer(answer: string): boolean {
  const normalized = answer.trim().toLowerCase();
  return (
    TRUST_ANSWERS.has(normalized) ||
    SESSION_ANSWERS.has(normalized) ||
    QUIT_ANSWERS.has(normalized) ||
    HOST_ANSWERS.has(normalized)
  );
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeTrustEntry(value: unknown): WorkspaceTrustEntry | null {
  if (!isRecord(value)) return null;
  const sandboxMode = value.sandboxMode === "shuru" ? "shuru" : value.sandboxMode === "off" ? "off" : null;
  if (!sandboxMode) return null;
  return {
    sandboxMode,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : "",
  };
}

export function getWorkspaceTrustPath(homeDir = os.homedir()): string {
  return path.join(homeDir, ".cortex/cli", WORKSPACE_TRUST_FILENAME);
}

export function getWorkspaceTrustKey(cwd = process.cwd()): string {
  try {
    return fs.realpathSync.native(cwd);
  } catch {
    return path.resolve(cwd);
  }
}

export function resolveWorkspaceTrustPromptAnswer(
  answer: string,
  sandboxSupported: boolean,
): WorkspaceTrustPromptDecision {
  const normalized = answer.trim().toLowerCase();
  const sandboxMode: SandboxMode = sandboxSupported ? "shuru" : "off";

  if (QUIT_ANSWERS.has(normalized)) {
    return { sandboxMode, remember: false, quit: true };
  }
  if (SESSION_ANSWERS.has(normalized)) {
    return { sandboxMode, remember: false };
  }
  if (HOST_ANSWERS.has(normalized)) {
    if (sandboxSupported) return { sandboxMode: "off", remember: true };
    return { sandboxMode: "off", remember: false, quit: true };
  }

  return { sandboxMode, remember: true };
}

export function loadWorkspaceTrustStore(trustPath = getWorkspaceTrustPath()): WorkspaceTrustStore {
  try {
    if (!fs.existsSync(trustPath)) return { version: 1, workspaces: {} };
    const parsed = JSON.parse(fs.readFileSync(trustPath, "utf-8")) as unknown;
    const rawWorkspaces = isRecord(parsed) && isRecord(parsed.workspaces) ? parsed.workspaces : {};
    const workspaces: Record<string, WorkspaceTrustEntry> = {};
    for (const [workspace, entry] of Object.entries(rawWorkspaces)) {
      const normalized = normalizeTrustEntry(entry);
      if (normalized) workspaces[workspace] = normalized;
    }
    return { version: 1, workspaces };
  } catch {
    return { version: 1, workspaces: {} };
  }
}

export function getWorkspaceTrustDecision(
  cwd = process.cwd(),
  trustPath = getWorkspaceTrustPath(),
): SandboxMode | null {
  const store = loadWorkspaceTrustStore(trustPath);
  return store.workspaces[getWorkspaceTrustKey(cwd)]?.sandboxMode ?? null;
}

export function saveWorkspaceTrustDecision(
  cwd: string,
  sandboxMode: SandboxMode,
  trustPath = getWorkspaceTrustPath(),
): void {
  const store = loadWorkspaceTrustStore(trustPath);
  store.workspaces[getWorkspaceTrustKey(cwd)] = {
    sandboxMode,
    updatedAt: new Date().toISOString(),
  };
  fs.mkdirSync(path.dirname(trustPath), { recursive: true, mode: 0o700 });
  fs.writeFileSync(trustPath, JSON.stringify(store, null, 2), { mode: 0o600 });
}
