import { execFileSync } from "node:child_process";
import type { TextareaRenderable } from "@opentui/core";
import { readTextFromHostClipboard } from "../utils/host-clipboard";
import type { CustomSubagentConfig } from "../utils/settings";
import { sanitizePastedFieldText } from "./field-paste";

export const CLIPBOARD_READ_HINT =
  process.platform === "linux"
    ? "Can't read clipboard: use Ctrl+Shift+V, or install wl-clipboard."
    : "Can't read clipboard: use your terminal's paste shortcut.";

const BUILTIN_TYPED_SLASH_COMMANDS = new Set([
  "/telegram",
  "/slack",
  "/login",
  "/signin",
  "/logout",
  "/signout",
  "/account",
  "/clear",
  "/model",
  "/models",
  "/sandbox",
  "/browser",
  "/recap",
  "/recaps",
  "/memory",
  "/mem",
  "/skills",
  "/skill",
  "/remote-control",
  "/mcp",
  "/mcps",
  "/agents",
  "/agent",
  "/schedule",
  "/schedules",
  "/quit",
  "/exit",
  "/q",
  "/review",
  "/verify",
  "/commit-push",
  "/commit-pr",
  "/project",
  "/projects",
  "/cd",
  "/btw",
  "/key",
  "/api-key",
  "/apikey",
  "/provider",
  "/providers",
  "/help",
]);

export function parseCustomSubagentSlashCommand(
  cmd: string,
  subagents: CustomSubagentConfig[],
): { agentName: string; prompt: string } | null {
  const trimmed = cmd.trim();
  if (!trimmed.startsWith("/")) return null;

  const body = trimmed.slice(1).trim();
  if (!body) return null;

  const commandToken = body.split(/\s+/, 1)[0]?.toLowerCase();
  if (commandToken && BUILTIN_TYPED_SLASH_COMMANDS.has(`/${commandToken}`)) {
    return null;
  }

  const lowerBody = body.toLowerCase();
  const sortedSubagents = [...subagents].sort((a, b) => b.name.length - a.name.length);
  const match = sortedSubagents.find((item) => {
    const lowerName = item.name.trim().toLowerCase();
    return lowerBody === lowerName || lowerBody.startsWith(`${lowerName} `);
  });
  if (!match) return null;

  return {
    agentName: match.name,
    prompt: body.slice(match.name.length).trim(),
  };
}

export function buildCustomSubagentSlashPrompt(agentName: string, prompt: string): string {
  return `Use the custom sub-agent "${agentName}" for this task.

Delegate the work with the \`task\` tool using:
- \`agent\`: "${agentName}"
- \`description\`: a short summary of the work
- \`prompt\`: a detailed prompt based on the user's request

User request:
${prompt}`;
}

/**
 * Insert the system clipboard into a modal text field.
 *
 * Many terminals send Ctrl+V as a plain key instead of a bracketed paste, so
 * each modal handles it itself. Returns false and reports the shared hint when
 * the clipboard is empty or the field is not a text area.
 */
export function insertClipboardText(
  target: TextareaRenderable | null,
  singleLine: boolean,
  reportError: (message: string) => void,
): boolean {
  const text = sanitizePastedFieldText(readTextFromHostClipboard() ?? "", { singleLine });
  if (!target || !text) {
    reportError(CLIPBOARD_READ_HINT);
    return false;
  }
  target.insertText(text);
  return true;
}

/** Current git branch for the session info panel. Never throws, and never shells out when git is missing. */
export function readGitBranch(cwd: string): string | null {
  try {
    const out = execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
      timeout: 500,
    });
    const branch = out.trim();
    return branch && branch !== "HEAD" ? branch : null;
  } catch {
    return null;
  }
}
