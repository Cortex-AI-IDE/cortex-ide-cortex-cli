import type { TranscriptRowModel } from "./rows";

/**
 * Pure navigation helpers for the transcript. No React, no terminal: the row
 * model from rows.ts is the only input, so all of this is unit-testable.
 */

export interface TranscriptMatch {
  /** Position of the match in the projected row list. */
  rowIndex: number;
  /** Entry index in the original message array. */
  entryIndex: number;
  /** The row that matched. */
  row: TranscriptRowModel;
}

/** A turn starts at a user message and ends at the following assistant text. */
export interface TurnAnchor {
  /** Index of the user message that opened the turn. */
  userIndex: number;
  /** Index of the assistant text that closed the turn, if any. */
  assistantIndex: number | null;
  /** Projected row position where the turn starts. */
  rowIndex: number;
  /** Short label for the timeline / jump list. */
  label: string;
}

function rowText(row: TranscriptRowModel): string {
  if (row.kind === "entry") return row.entry.content;
  if (row.kind === "group") return row.entries.map(({ entry }) => entry.content).join("\n");
  return "";
}

function rowEntryIndex(row: TranscriptRowModel): number {
  if (row.kind === "entry") return row.index;
  if (row.kind === "group") return row.startIndex;
  return row.endIndex;
}

/**
 * Case-insensitive substring search across projected rows. Groups expose the
 * concatenated text of their members so a query can find a folded command.
 * Results stay in row order; an empty query returns no matches.
 */
export function findInRows(rows: TranscriptRowModel[], query: string): TranscriptMatch[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [];
  const matches: TranscriptMatch[] = [];
  rows.forEach((row, rowIndex) => {
    if (rowText(row).toLowerCase().includes(needle)) {
      matches.push({ rowIndex, entryIndex: rowEntryIndex(row), row });
    }
  });
  return matches;
}

/** Cycle through matches with wrap-around, starting before the first one. */
export function nextMatchIndex(current: number, matchCount: number, direction: 1 | -1 = 1): number {
  if (matchCount <= 0) return -1;
  return (((current + direction) % matchCount) + matchCount) % matchCount;
}

/** Short single-line preview of a row, for the find bar and timeline. */
export function rowPreview(row: TranscriptRowModel, maxLength = 60): string {
  let text: string;
  if (row.kind === "entry") {
    const kind = row.entry.type === "user" ? "You" : row.entry.type === "assistant" ? "Cortex" : "Tool";
    text = `${kind}: ${row.entry.content}`;
  } else if (row.kind === "group") {
    text = `Group: ${row.entries.map(({ entry }) => entry.content).join(", ")}`;
  } else {
    text = "Turn complete";
  }
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length <= maxLength ? flat : `${flat.slice(0, maxLength - 1).trimEnd()}…`;
}

/**
 * Build a jump list of turns from projected rows. A turn opens at a user row
 * and closes at the next assistant row; footers are ignored.
 */
export function buildTurnAnchors(rows: TranscriptRowModel[]): TurnAnchor[] {
  const anchors: TurnAnchor[] = [];
  let open: TurnAnchor | null = null;
  rows.forEach((row, rowIndex) => {
    if (row.kind !== "entry") return;
    if (row.entry.type === "user") {
      if (open) anchors.push(open);
      open = {
        userIndex: row.index,
        assistantIndex: null,
        rowIndex,
        label: rowPreview(row),
      };
    } else if (row.entry.type === "assistant" && open) {
      open.assistantIndex = row.index;
      anchors.push(open);
      open = null;
    }
  });
  if (open) anchors.push(open);
  return anchors;
}

/**
 * Resolve the row index to scroll to for a match or anchor. Prefers the
 * assistant reply when jumping to a turn so the answer is in view.
 */
export function anchorRowIndex(anchor: TurnAnchor, rows: TranscriptRowModel[]): number {
  if (anchor.assistantIndex === null) return anchor.rowIndex;
  const found = rows.findIndex((row) => row.kind === "entry" && row.index === anchor.assistantIndex);
  return found >= 0 ? found : anchor.rowIndex;
}
