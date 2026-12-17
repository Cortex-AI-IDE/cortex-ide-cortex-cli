import type { ChatEntry } from "../types/index";

/**
 * Row projection for the transcript, modelled on opencode's rows.ts.
 *
 * The message array stays the source of truth; this pure reducer projects it
 * into render rows, folding runs of consecutive "quiet" tool results into one
 * collapsible group ("3 commands, 1 edit, 2 reads"). Rich results (plans,
 * todos, tasks, media, failures, long output) always keep their own row.
 *
 * No React, no terminal: unit-testable in isolation.
 */

export type Verbosity = "low" | "high";

/** Minimum run of quiet tool results before it folds into a group. */
export const GROUP_MIN_SIZE = 3;

/** Tool results whose output stays collapsed below this many lines are quiet. */
export const QUIET_OUTPUT_MAX_LINES = 8;

/** Category buckets used in the group summary line. */
export type ToolCategory = "commands" | "edits" | "reads" | "searches" | "tools";

export interface TurnStats {
  /** Wall time from the user message to the final assistant text, ms. */
  durationMs: number;
  toolCount: number;
}

export type TranscriptRowModel =
  | { kind: "entry"; index: number; entry: ChatEntry }
  | {
      kind: "group";
      /** Index of the first entry in the group; also its expansion key. */
      startIndex: number;
      entries: { index: number; entry: ChatEntry }[];
      counts: Partial<Record<ToolCategory, number>>;
      /** Wall time from first to last result in the group, ms. */
      durationMs: number;
    }
  | {
      kind: "turn-footer";
      endIndex: number;
      stats: TurnStats;
    };

/** A row that belongs to a continuous run of tool activity. */
export function isToolRow(row: TranscriptRowModel): boolean {
  if (row.kind === "group") return true;
  if (row.kind !== "entry") return false;
  return row.entry.type === "tool_call" || row.entry.type === "tool_result";
}

/**
 * Blank lines above a row: none between consecutive tool rows, one everywhere
 * else. A run of tool calls then reads as a single block, while prose and
 * results keep the separation that makes them scannable.
 */
export function rowGap(previous: TranscriptRowModel | null, row: TranscriptRowModel): number {
  if (!previous) return 0;
  return isToolRow(previous) && isToolRow(row) ? 0 : 1;
}

const CATEGORY_BY_TOOL: Record<string, ToolCategory> = {
  bash: "commands",
  process_logs: "commands",
  process_stop: "commands",
  process_list: "commands",
  write_file: "edits",
  edit_file: "edits",
  read_file: "reads",
  grep: "searches",
  glob: "searches",
  search_web: "searches",
  search_x: "searches",
  semantic_search: "searches",
};

export function categoryForTool(name: string): ToolCategory {
  return CATEGORY_BY_TOOL[name] ?? "tools";
}

const NO_OUTPUT_PLACEHOLDERS = new Set(["Command executed successfully (no output)", "Success", ""]);

/**
 * A tool result is "quiet" when its dedicated view is just a one-line row:
 * success, no rich payload, and no long output worth showing. Everything
 * else (failures, diffs, plans, media, long bash output) keeps its own row.
 */
export function isQuietToolResult(entry: ChatEntry): boolean {
  if (entry.type !== "tool_result") return false;
  const result = entry.toolResult;
  if (!result || result.success === false) return false;
  if (
    result.diff ||
    result.plan ||
    result.task ||
    result.delegation ||
    result.backgroundProcess ||
    (result.media?.length ?? 0) > 0 ||
    (result.lspDiagnostics?.length ?? 0) > 0
  ) {
    return false;
  }
  const name = entry.toolCall?.function.name ?? "";
  // These have structured views regardless of payload size.
  if (
    name === "ask_user" ||
    name === "todo_write" ||
    name === "delegation_list" ||
    name === "delegation_read" ||
    name === "lsp"
  ) {
    return false;
  }
  const body = entry.content.trim();
  if (NO_OUTPUT_PLACEHOLDERS.has(body)) return true;
  return body.split("\n").length <= QUIET_OUTPUT_MAX_LINES;
}

/** "3 commands, 1 edit, 2 reads" — singular/plural aware, stable order. */
export function summarizeCounts(counts: Partial<Record<ToolCategory, number>>): string {
  const order: ToolCategory[] = ["commands", "edits", "reads", "searches", "tools"];
  const singular: Record<ToolCategory, string> = {
    commands: "command",
    edits: "edit",
    reads: "read",
    searches: "search",
    tools: "tool",
  };
  const parts: string[] = [];
  for (const cat of order) {
    const n = counts[cat] ?? 0;
    if (n > 0) parts.push(`${n} ${n === 1 ? singular[cat] : cat}`);
  }
  return parts.join(", ");
}

/**
 * Project entries into rows. At "high" verbosity every entry keeps its own
 * row (today's behaviour). At "low", runs of >= GROUP_MIN_SIZE consecutive
 * quiet tool results fold into one group row.
 */
export function reduceRows(entries: ChatEntry[], verbosity: Verbosity = "low"): TranscriptRowModel[] {
  const rows: TranscriptRowModel[] = [];
  let run: { index: number; entry: ChatEntry }[] = [];
  // Turn tracking: a turn opens at a user message and closes at the next
  // assistant text that follows at least one tool result.
  let turnStart: Date | null = null;
  let turnToolCount = 0;

  const flushRun = () => {
    if (run.length === 0) return;
    if (verbosity === "low" && run.length >= GROUP_MIN_SIZE) {
      const counts: Partial<Record<ToolCategory, number>> = {};
      for (const { entry } of run) {
        const cat = categoryForTool(entry.toolCall?.function.name ?? "");
        counts[cat] = (counts[cat] ?? 0) + 1;
      }
      const first = run[0]!;
      const last = run[run.length - 1]!;
      rows.push({
        kind: "group",
        startIndex: first.index,
        entries: run,
        counts,
        durationMs: Math.max(0, last.entry.timestamp.getTime() - first.entry.timestamp.getTime()),
      });
    } else {
      for (const item of run) rows.push({ kind: "entry", index: item.index, entry: item.entry });
    }
    run = [];
  };

  const closeTurn = (at: Date, endIndex: number) => {
    if (turnStart && turnToolCount > 0) {
      rows.push({
        kind: "turn-footer",
        endIndex,
        stats: {
          durationMs: Math.max(0, at.getTime() - turnStart.getTime()),
          toolCount: turnToolCount,
        },
      });
    }
    turnStart = null;
    turnToolCount = 0;
  };

  entries.forEach((entry, index) => {
    if (entry.type === "user") {
      flushRun();
      closeTurn(entry.timestamp, index);
      turnStart = entry.timestamp;
      rows.push({ kind: "entry", index, entry });
      return;
    }
    if (entry.type === "tool_result") {
      turnToolCount += 1;
    }
    if (isQuietToolResult(entry)) {
      run.push({ index, entry });
    } else {
      flushRun();
      rows.push({ kind: "entry", index, entry });
      // Text before any tool ran ("Reading the file now.") is narration inside the turn, not its end.
      if (entry.type === "assistant" && turnToolCount > 0) closeTurn(entry.timestamp, index);
    }
  });
  flushRun();
  return rows;
}

/**
 * "12.4s · 3 tools" — the one-line summary under a finished turn. A duration
 * under 0.1s is left out ("3 tools"): entries reloaded from storage can share
 * one timestamp, and "0.0s" would be wrong.
 */
export function formatTurnStats(stats: TurnStats): string {
  const tools = `${stats.toolCount} ${stats.toolCount === 1 ? "tool" : "tools"}`;
  if (stats.durationMs < 100) return tools;
  const seconds = stats.durationMs / 1000;
  const duration =
    seconds >= 60 ? `${Math.floor(seconds / 60)}m ${Math.round(seconds % 60)}s` : `${seconds.toFixed(1)}s`;
  return `${duration} · ${tools}`;
}

/**
 * The agent's rail beside each row: none on user messages (they carry their
 * own mode-coloured rail) and on anything before the first one; a body segment
 * on every other row of a turn; an end cap on the turn's footer.
 */
export type RailRole = "none" | "body" | "end";

export function railRoles(rows: TranscriptRowModel[]): RailRole[] {
  let inTurn = false;
  return rows.map((row) => {
    if (row.kind === "entry" && row.entry.type === "user") {
      inTurn = true;
      return "none";
    }
    if (!inTurn) return "none";
    return row.kind === "turn-footer" ? "end" : "body";
  });
}
