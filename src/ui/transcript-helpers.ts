import type { ChatEntry, FileDiff, ToolCall } from "../types/index";
import { cleanToolOutput } from "./ansi";
import { fixHunkCounts, isBodyLine, parseHunkHeader } from "./patch-hunks";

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

/**
 * Trim a patch to its first `maxRows` body lines, so a long edit stays inside
 * the transcript budget. Headers are kept only for hunks that still have rows,
 * and their counts are corrected: the renderer refuses a patch whose counts
 * disagree with its lines.
 */
export function truncatePatch(patch: string, maxRows: number): { patch: string; hidden: number } {
  const lines = patch.split("\n");
  const kept: string[] = [];
  let pendingHeaders: string[] = [];
  let inHunk = false;
  let keptRows = 0;
  let totalRows = 0;

  for (const line of lines) {
    if (inHunk && isBodyLine(line)) {
      totalRows++;
      if (keptRows >= maxRows) continue;
      kept.push(...pendingHeaders, line);
      pendingHeaders = [];
      keptRows++;
      continue;
    }
    if (inHunk && line.startsWith("\\")) {
      if (keptRows === totalRows) kept.push(line);
      continue;
    }
    inHunk = parseHunkHeader(line) !== null;
    pendingHeaders.push(line);
  }

  if (keptRows === totalRows) return { patch, hidden: 0 };
  return { patch: fixHunkCounts(kept).join("\n"), hidden: totalRows - keptRows };
}

/** Strip the bash tool's no-output placeholder; empty means nothing to show.
 * Shell text is normalised first, so colour codes and overwritten progress
 * lines never reach the transcript or skew the line count. */
export function toolOutputBody(content: string): string {
  const trimmed = cleanToolOutput(content).trim();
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

/**
 * Line count of a file body, ignoring shell noise and one trailing newline.
 * Used for the inline `Read path · 148 lines` row, so a read reports its size
 * without the body being rendered.
 */
export function bodyLineCount(content: string): number {
  const lines = cleanToolOutput(content).split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines.filter((line) => line.trim().length > 0).length;
}

export function toolArgs(tc?: ToolCall): string {
  if (!tc) return "";
  try {
    const a = JSON.parse(tc.function.arguments);
    if (tc.function.name === "bash") return a.command || "";
    if (tc.function.name === "grep" || tc.function.name === "glob") return a.pattern || "";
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

/**
 * The glyph in a tool row's icon column. One character each, so labels in a
 * long transcript share a left edge; the glyph says which kind of tool ran
 * before the label is read.
 */
const TOOL_GLYPHS: Record<string, string> = {
  ask_user: "?",
  bash: "$",
  delegate: "◆",
  delegation_list: "◆",
  delegation_read: "◆",
  edit_file: "←",
  generate_image: "▣",
  generate_video: "▣",
  glob: "✱",
  grep: "✱",
  lsp: "⌖",
  process_list: "▤",
  process_logs: "▤",
  process_stop: "▤",
  read_file: "→",
  search_web: "✱",
  search_x: "✱",
  skill: "✦",
  task: "◆",
  todo_write: "≡",
  web_fetch: "⇣",
  write_file: "←",
};

export function toolGlyph(name: string): string {
  return TOOL_GLYPHS[name] ?? "→";
}

/** What kind of work a tool does, so the rail can encode it in colour. */
export type ToolRailTone = "read" | "write" | "run" | "search" | "agent" | "plan";

const TOOL_RAIL_TONES: Record<string, ToolRailTone> = {
  glob: "read",
  grep: "read",
  read_file: "read",
  lsp: "read",
  edit_file: "write",
  write_file: "write",
  generate_image: "write",
  generate_video: "write",
  bash: "run",
  process_list: "run",
  process_logs: "run",
  process_stop: "run",
  search_web: "search",
  search_x: "search",
  web_fetch: "search",
  task: "agent",
  delegate: "agent",
  delegation_list: "agent",
  delegation_read: "agent",
  ask_user: "plan",
  generate_plan: "plan",
  skill: "plan",
  todo_write: "plan",
};

export function toolRailTone(name: string): ToolRailTone {
  return TOOL_RAIL_TONES[name] ?? "run";
}

/**
 * A finished tool's result, in a few words, so a collapsed row still reports
 * what happened: `grep pattern · 3 matches`, `glob src/** · 12 files`.
 */
export function toolResultCount(name: string, content: string): string {
  const body = cleanToolOutput(content).trim();
  if (!body) return "";

  if (name === "grep") {
    const found = body.match(/^Found (\d+) match(?:es)?/);
    if (found) return `${found[1]} ${found[1] === "1" ? "match" : "matches"}`;
    if (body.startsWith("No matches found")) return "0 matches";
    return "";
  }

  if (name === "glob") {
    if (body.startsWith("No files matched")) return "0 files";
    const files = body.split("\n").filter((line) => line.trim().length > 0).length;
    return `${files} ${files === 1 ? "file" : "files"}`;
  }

  if (name === "read_file") {
    const lines = bodyLineCount(body);
    return lines > 0 ? `${lines} lines` : "";
  }

  return "";
}

/** Append a result count to a label, keeping the row clean when there is none. */
export function withCount(label: string, count: string): string {
  return count ? `${label} · ${count}` : label;
}

/**
 * One readable line out of a thinking block. Takes the first non-empty line,
 * flattens its whitespace, and cuts at a word boundary: a plain character
 * slice lands mid word and reads as broken text.
 */
export function reasoningSummary(text: string, maxChars = 110): string {
  const firstLine = text.split("\n").find((line) => line.trim().length > 0) ?? "";
  const flat = firstLine.replace(/\s+/g, " ").trim();
  if (flat.length <= maxChars) return flat;
  const cut = flat.slice(0, maxChars);
  const lastSpace = cut.lastIndexOf(" ");
  const body = lastSpace > maxChars * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${body.trimEnd()}…`;
}

/** Non-empty lines in a thinking block, so the row can say how much is there. */
export function reasoningLineCount(text: string): number {
  return text.split("\n").filter((line) => line.trim().length > 0).length;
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

/** Below this width a side by side diff leaves both halves too narrow to read. */
export const SPLIT_DIFF_MIN_WIDTH = 110;

/**
 * Side by side only when both sides have lines and the window is wide enough.
 * A new file or a pure addition/removal left one half blank and squeezed the
 * code into the other.
 */
export function showSplitDiff(width: number, diff: Pick<FileDiff, "additions" | "removals">): boolean {
  return width >= SPLIT_DIFF_MIN_WIDTH && diff.additions > 0 && diff.removals > 0;
}
