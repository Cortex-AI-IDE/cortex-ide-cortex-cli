import type { ChatEntry, ToolCall } from "../types/index";

/**
 * Pure helpers shared by the transcript views. No React, no terminal: these
 * are unit-testable in isolation and are the first step in breaking up the
 * app.tsx monolith.
 */

export type DiffRow =
  | { kind: "context"; oldNum: number; newNum: number; text: string }
  | { kind: "added"; newNum: number; text: string }
  | { kind: "removed"; oldNum: number; text: string }
  | { kind: "separator"; count: number };

export const MAX_DIFF_ROWS = 20;
export const LINE_NUM_WIDTH = 4;
export const TOOL_OUTPUT_COLLAPSED_LINES = 8;

export function parsePatch(patch: string): DiffRow[] {
  const lines = patch.split("\n");
  const rows: DiffRow[] = [];
  let oldLine = 0;
  let newLine = 0;
  let prevOldEnd = 0;

  for (const line of lines) {
    const hunkMatch = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
    if (hunkMatch) {
      oldLine = parseInt(hunkMatch[1], 10);
      newLine = parseInt(hunkMatch[2], 10);
      const skipped = oldLine - prevOldEnd - 1;
      if (skipped > 0) {
        rows.push({ kind: "separator", count: skipped });
      }
      continue;
    }

    if (line.startsWith("---") || line.startsWith("+++") || line.startsWith("\\")) continue;
    if (line.startsWith("Index:") || line.startsWith("====")) continue;

    if (line.startsWith("-")) {
      rows.push({ kind: "removed", oldNum: oldLine, text: line.slice(1) });
      oldLine++;
      prevOldEnd = oldLine - 1;
    } else if (line.startsWith("+")) {
      rows.push({ kind: "added", newNum: newLine, text: line.slice(1) });
      newLine++;
    } else if (line.length > 0 || (oldLine > 0 && newLine > 0)) {
      const content = line.startsWith(" ") ? line.slice(1) : line;
      rows.push({ kind: "context", oldNum: oldLine, newNum: newLine, text: content });
      oldLine++;
      newLine++;
      prevOldEnd = oldLine - 1;
    }
  }

  return rows;
}

/** True when an edit's diff is long enough to offer ctrl+e expansion. */
export function diffIsExpandable(entry: ChatEntry): boolean {
  if (entry.type !== "tool_result") return false;
  const patch = entry.toolResult?.diff?.patch;
  if (!patch) return false;
  return parsePatch(patch).length > MAX_DIFF_ROWS;
}

/** Strip the bash tool's no-output placeholder; empty means nothing to show. */
export function toolOutputBody(content: string): string {
  const trimmed = content.trim();
  if (!trimmed || trimmed === "Command executed successfully (no output)" || trimmed === "Success") return "";
  return trimmed;
}

/** True when a tool result's output is long enough to offer ctrl+e expansion. */
export function toolOutputIsExpandable(entry: ChatEntry): boolean {
  if (entry.type !== "tool_result") return false;
  if (entry.toolCall?.function.name !== "bash") return false;
  if (entry.toolResult?.success === false) return false;
  if (entry.toolResult?.backgroundProcess) return false;
  return toolOutputBody(entry.content).split("\n").length > TOOL_OUTPUT_COLLAPSED_LINES;
}

export function truncateBlock(text: string, maxLines: number): string {
  const lines = text.split("\n");
  if (lines.length <= maxLines) return text;
  return [...lines.slice(0, maxLines), `… ${lines.length - maxLines} more lines`].join("\n");
}

export function toolArgs(tc?: ToolCall): string {
  if (!tc) return "";
  try {
    const a = JSON.parse(tc.function.arguments);
    if (tc.function.name === "bash") return a.command || "";
    if (tc.function.name === "read_file" || tc.function.name === "write_file" || tc.function.name === "edit_file")
      return a.path || "";
    if (tc.function.name === "generate_image" || tc.function.name === "generate_video") return a.prompt || "";
    if (tc.function.name === "task") return a.description || "";
    if (tc.function.name === "lsp") return `${a.operation || "query"} ${a.filePath || ""}`.trim();
    if (tc.function.name === "delegate") return a.description || "";
    if (tc.function.name === "delegation_read") return a.id || "";
    if (tc.function.name === "web_fetch") return a.url || "";
    if (tc.function.name === "process_logs" || tc.function.name === "process_stop")
      return a.id != null ? String(a.id) : "";
    return a.query || "";
  } catch {
    return "";
  }
}

export function tryParseArg(tc: ToolCall | undefined, key: string): string {
  if (!tc) return "";
  try {
    return JSON.parse(tc.function.arguments)[key] || "";
  } catch {
    return "";
  }
}

export function toolLabel(tc: ToolCall): string {
  const args = toolArgs(tc);
  if (tc.function.name === "bash") {
    try {
      const parsed = JSON.parse(tc.function.arguments);
      if (parsed.background) return `Background: ${args || "Starting process..."}`;
    } catch {
      /* */
    }
    return args || "Running command...";
  }
  if (tc.function.name === "read_file") return `Read ${args}`;
  if (tc.function.name === "write_file") return `Write ${args}`;
  if (tc.function.name === "edit_file") return `Edit ${args}`;
  if (tc.function.name === "search_web") return `Web Search "${args}"`;
  if (tc.function.name === "search_x") return `X Search "${args}"`;
  if (tc.function.name === "web_fetch") return `Fetch ${args}`;
  if (tc.function.name === "generate_image") return `Generate image "${args}"`;
  if (tc.function.name === "generate_video") return `Generate video "${args}"`;
  if (tc.function.name === "task") return `Task ${args}`;
  if (tc.function.name === "delegate") return `Background ${args}`;
  if (tc.function.name === "delegation_read") return `Read delegation ${args}`;
  if (tc.function.name === "delegation_list") return "List delegations";
  if (tc.function.name === "process_logs") return `Logs for process ${args}`;
  if (tc.function.name === "process_stop") return `Stop process ${args}`;
  if (tc.function.name === "process_list") return "List processes";
  if (tc.function.name === "generate_plan") return "Generating plan...";
  if (tc.function.name === "todo_write") return "Updating tasks";
  if (tc.function.name === "ask_user") return "Asking you a question";
  return `${tc.function.name} ${args}`.trim();
}

export function compactTaskLabel(label: string): string {
  const words = label.trim().split(/\s+/).filter(Boolean);
  if (words.length <= 3) return label.trim() || "Working";
  return `${words.slice(0, 3).join(" ")}...`;
}

export function trunc(s: string, n: number): string {
  return s.length <= n ? s : `${s.slice(0, n)}…`;
}

export function truncateLine(s: string, n: number): string {
  return trunc(s.replace(/\s+/g, " ").trim(), n);
}
