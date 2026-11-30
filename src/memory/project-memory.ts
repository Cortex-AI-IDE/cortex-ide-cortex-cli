import * as fs from "fs";
import * as path from "path";
import { getCortexSubdir } from "../utils/cortex-dirs";

const MEMORY_MAX_BYTES = 8 * 1024;
const MEMORY_BODY_MAX_CHARS = 1_000;
const MEMORY_HEADER =
  "# Project Memory\n\nLocal-only notes written by Cortex CLI (auto-updated from session recaps). Not committed to git.";

interface MemoryEntry {
  date: string;
  sessionId: string | null;
  body: string;
}

export function getMemoryFilePath(cwd: string): string {
  return path.join(getCortexSubdir(cwd, "memory"), "MEMORY.md");
}

export function readProjectMemory(cwd: string): string | null {
  try {
    const filePath = getMemoryFilePath(cwd);
    if (!fs.existsSync(filePath)) return null;
    const text = fs.readFileSync(filePath, "utf-8").trim();
    return text.length > 0 ? text : null;
  } catch {
    return null;
  }
}

export function upsertMemoryEntry(cwd: string, sessionId: string | null, text: string): boolean {
  try {
    const body = text.trim();
    if (!body) return false;

    const filePath = getMemoryFilePath(cwd);
    const existing = readProjectMemory(cwd) ?? MEMORY_HEADER;
    const { header, entries } = parseMemory(existing);

    const today = new Date().toISOString().slice(0, 10);
    const nextBody = body.length > MEMORY_BODY_MAX_CHARS ? `${body.slice(0, MEMORY_BODY_MAX_CHARS)}…` : body;
    const replacement: MemoryEntry = { date: today, sessionId, body: nextBody };

    const index = sessionId ? entries.findIndex((entry) => entry.sessionId === sessionId) : -1;
    if (index >= 0) {
      entries[index] = replacement;
    } else {
      entries.push(replacement);
    }

    // Over the size cap, drop the oldest session recaps first. Sections
    // without a session id are not ours (Cortex Desktop writes "Conversation
    // Summary" and "Other Memories" into the same file), so they are kept.
    let output = serializeMemory(header, entries);
    while (Buffer.byteLength(output, "utf-8") > MEMORY_MAX_BYTES) {
      const oldest = entries.findIndex((entry) => entry.sessionId !== null && entry !== replacement);
      if (oldest < 0) break;
      entries.splice(oldest, 1);
      output = serializeMemory(header, entries);
    }

    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(filePath, output, "utf-8");
    return true;
  } catch {
    // Memory updates are best-effort and must never break a session.
    return false;
  }
}

const SUMMARY_TITLE = "Conversation Summary (auto-updated on compaction)";
const SUMMARY_MAX_CHARS = 2_500;

/**
 * Put the latest compaction checkpoint in the "Conversation Summary" section
 * (the same section Cortex Desktop fills), so the next session starts from
 * where this one left off. The checkpoint's own headings are pushed one level
 * down so they stay inside the section.
 */
export function updateConversationSummary(cwd: string, sessionId: string | null, summary: string): boolean {
  try {
    const trimmed = summary.trim();
    if (!trimmed) return false;
    const filePath = getMemoryFilePath(cwd);
    const { header, entries } = parseMemory(readProjectMemory(cwd) ?? MEMORY_HEADER);

    const capped = trimmed.length > SUMMARY_MAX_CHARS ? `${trimmed.slice(0, SUMMARY_MAX_CHARS)}…` : trimmed;
    // "## " starts a memory section, so every checkpoint heading becomes ### or deeper.
    const nested = capped.replace(
      /^(#{1,5}) /gm,
      (_, hashes: string) => `${"#".repeat(Math.max(3, hashes.length + 1))} `,
    );
    const stamp = new Date().toISOString().slice(0, 16).replace("T", " ");
    const body = `Last compacted: ${stamp} UTC${sessionId ? ` · session ${sessionId}` : ""}\n\n${nested}`;

    const index = entries.findIndex(
      (entry) => entry.sessionId === null && entry.date.startsWith("Conversation Summary"),
    );
    const section: MemoryEntry = { date: SUMMARY_TITLE, sessionId: null, body };
    if (index >= 0) entries[index] = section;
    else entries.unshift(section);

    let output = serializeMemory(header, entries);
    while (Buffer.byteLength(output, "utf-8") > MEMORY_MAX_BYTES) {
      const oldest = entries.findIndex((entry) => entry.sessionId !== null);
      if (oldest < 0) break;
      entries.splice(oldest, 1);
      output = serializeMemory(header, entries);
    }

    fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
    fs.writeFileSync(filePath, output, "utf-8");
    return true;
  } catch {
    // Best-effort, like recap updates.
    return false;
  }
}

function parseMemory(content: string): { header: string; entries: MemoryEntry[] } {
  const lines = content.split("\n");
  const headerLines: string[] = [];
  const entries: MemoryEntry[] = [];
  let current: MemoryEntry | null = null;

  for (const line of lines) {
    if (line.startsWith("## ")) {
      if (current) entries.push(current);
      current = parseEntryHeader(line);
      continue;
    }
    if (current) {
      current.body = current.body.length > 0 ? `${current.body}\n${line}` : line;
    } else {
      headerLines.push(line);
    }
  }
  if (current) entries.push(current);

  return { header: headerLines.join("\n").trim() || MEMORY_HEADER, entries };
}

function parseEntryHeader(line: string): MemoryEntry {
  const rest = line.slice(3).trim();
  const sessionMatch = rest.match(/^(\d{4}-\d{2}-\d{2})\s+·\s+session\s+(\S+)$/);
  if (sessionMatch) {
    return { date: sessionMatch[1], sessionId: sessionMatch[2], body: "" };
  }
  const dateMatch = rest.match(/^(\d{4}-\d{2}-\d{2})/);
  return { date: dateMatch?.[1] ?? rest, sessionId: null, body: "" };
}

function serializeMemory(header: string, entries: MemoryEntry[]): string {
  const parts = [header.trim()];
  for (const entry of entries) {
    const label = entry.sessionId ? `${entry.date} · session ${entry.sessionId}` : entry.date;
    parts.push(`## ${label}\n${entry.body.trim()}`);
  }
  return `${parts.join("\n\n")}\n`;
}
