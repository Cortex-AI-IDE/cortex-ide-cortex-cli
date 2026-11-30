import type { RecentProject } from "../storage/workspaces";

/** One row in the `/project` picker: a recent workspace or a typed path. */
export interface ProjectPickerRow {
  path: string;
  name: string;
  /** True for the "open the folder you just typed" row. */
  typed: boolean;
}

/**
 * Rows for the `/project` picker: recent workspaces narrowed by the typed
 * query, plus an extra row for the query itself so a folder that was never
 * opened is still reachable without leaving the picker.
 */
export function buildProjectPickerRows(entries: RecentProject[], query: string): ProjectPickerRow[] {
  const trimmed = query.trim();
  const lower = trimmed.toLowerCase();
  const rows: ProjectPickerRow[] = (
    lower
      ? entries.filter((entry) => entry.name.toLowerCase().includes(lower) || entry.path.toLowerCase().includes(lower))
      : entries
  ).map((entry) => ({ path: entry.path, name: entry.name, typed: false }));

  // Skip the extra row when the query already names a listed project, so the
  // same folder never shows up twice.
  if (trimmed && !rows.some((row) => row.path === trimmed)) {
    rows.push({ path: trimmed, name: trimmed, typed: true });
  }

  return rows;
}

/** Control characters mean the "paste" was binary, not a path. */
function hasControlChars(value: string): boolean {
  for (const ch of value) {
    const code = ch.charCodeAt(0);
    if (code === 0x7f) return true;
    if (code < 0x20 && ch !== "\t") return true;
  }
  return false;
}

/**
 * Turn pasted clipboard text into a path the picker can open.
 *
 * Terminal drag-and-drop and "Copy as Pathname" hand over all sorts of shapes:
 * quoted strings, shell-escaped spaces, `file://` URLs, `%20` escapes and
 * multi-line selections. Everything here is best effort — a null return means
 * "not a path", so the caller can ignore the paste instead of filling the
 * query with mojibake.
 */
export function normalizePastedPath(text: string): string | null {
  const line = text
    .split(/\r?\n/)
    .map((part) => part.trim())
    .find((part) => part.length > 0);
  if (!line || hasControlChars(line)) return null;

  let value = line;
  // file:///Users/me/code → /Users/me/code
  if (/^file:\/\//i.test(value)) {
    value = value.replace(/^file:\/\//i, "");
    try {
      value = decodeURIComponent(value);
    } catch {
      /* leave the raw value when the escapes are malformed */
    }
  }
  // "…", '…', `…` and <…> wrappers added by file managers.
  value = value.replace(/^["'`<]/, "").replace(/["'`>]$/, "");
  // /Users/me/My\ Folder → /Users/me/My Folder (shell-escaped drag and drop).
  value = value.replace(/\\ /g, " ");
  value = value.trim();

  return value.length > 0 ? value : null;
}
