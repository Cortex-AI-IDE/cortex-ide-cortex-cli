import { randomBytes } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { ToolSet } from "ai";

/**
 * One cap for every tool result the model sees.
 *
 * Tool output went into the conversation whole: `bash` could return 10 MB and
 * every byte was resent with each later request, so a few large outputs filled
 * a 128k window. Each result is now cut to MAX_LINES lines or MAX_BYTES bytes,
 * whichever comes first, at a line boundary. The full text is saved under
 * ~/.cortex/cli/tool-output/ and the marker gives its path, so the model can
 * read_file or grep the rest when it needs to (OpenCode's ToolOutput design).
 */

export const MAX_LINES = 2_000;
export const MAX_BYTES = 50 * 1024;
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;

export interface ToolOutputOptions {
  /** Where full outputs are saved; defaults to ~/.cortex/cli/tool-output. */
  dir?: string;
  maxLines?: number;
  maxBytes?: number;
}

export function defaultToolOutputDir(): string {
  return path.join(os.homedir(), ".cortex", "cli", "tool-output");
}

let swept = false;
/** Delete saved outputs older than a week, once per process. */
function sweep(dir: string): void {
  if (swept) return;
  swept = true;
  try {
    const cutoff = Date.now() - RETENTION_MS;
    for (const name of fs.readdirSync(dir)) {
      if (!name.startsWith("tool_")) continue;
      const file = path.join(dir, name);
      if (fs.statSync(file).mtimeMs < cutoff) fs.rmSync(file, { force: true });
    }
  } catch {
    /* nothing to sweep */
  }
}

function save(text: string, dir: string): string | undefined {
  try {
    fs.mkdirSync(dir, { recursive: true });
    sweep(dir);
    const file = path.join(dir, `tool_${Date.now()}_${randomBytes(4).toString("hex")}.txt`);
    fs.writeFileSync(file, text, "utf8");
    return file;
  } catch {
    return undefined;
  }
}

/** Index just past the first `maxLines` lines (excluding that line break). */
function afterLines(text: string, maxLines: number): number {
  let index = -1;
  for (let i = 0; i < maxLines; i++) {
    index = text.indexOf("\n", index + 1);
    if (index < 0) return text.length;
  }
  return index;
}

/** Longest prefix of `text` that fits in `maxBytes` of UTF-8, as a string index. */
function byteBoundary(text: string, maxBytes: number): number {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) return text.length;
  const cut = Buffer.from(text, "utf8").subarray(0, maxBytes).toString("utf8");
  // A multi-byte character split at the boundary decodes to U+FFFD; drop it.
  return cut.endsWith("�") ? cut.length - 1 : cut.length;
}

export interface TruncatedText {
  text: string;
  truncated: boolean;
  savedPath?: string;
}

export function truncateToolText(text: string, options: ToolOutputOptions = {}): TruncatedText {
  const maxLines = options.maxLines ?? MAX_LINES;
  const maxBytes = options.maxBytes ?? MAX_BYTES;
  const lineEnd = afterLines(text, maxLines);
  const byteEnd = byteBoundary(text, maxBytes);
  if (lineEnd >= text.length && byteEnd >= text.length) return { text, truncated: false };

  let end = Math.min(lineEnd, byteEnd);
  // Prefer ending on a whole line; keep the cut line only when it is the first.
  const lastBreak = text.lastIndexOf("\n", end - 1);
  const lastLineCut = end < text.length && text[end] !== "\n" && lastBreak < 0;
  if (end < text.length && text[end] !== "\n" && lastBreak >= 0) end = lastBreak;
  const shown = text.slice(0, end);

  const totalLines = text.split("\n").length;
  const shownLines = shown === "" ? 0 : shown.split("\n").length;
  const savedPath = save(text, options.dir ?? defaultToolOutputDir());
  const where = savedPath
    ? `full output saved to ${savedPath}; read_file it with start_line, or grep it, to see the rest`
    : "full output could not be saved";
  const marker = `[showing lines 1-${shownLines} of ${totalLines}${lastLineCut ? " (last line cut)" : ""}; ${where}]`;
  return { text: `${shown}\n${marker}`, truncated: true, savedPath };
}

function capString(value: unknown, options: ToolOutputOptions): unknown {
  return typeof value === "string" ? truncateToolText(value, options).text : value;
}

/**
 * The same result with its text capped: a plain string, the `output` and
 * `error` of a ToolResult, or the text parts of an MCP result. Anything else,
 * and anything already small, comes back as the same object.
 */
export function capToolResult(result: unknown, options: ToolOutputOptions = {}): unknown {
  if (typeof result === "string") return capString(result, options);
  if (!result || typeof result !== "object") return result;
  const record = result as Record<string, unknown>;
  let changed = false;
  const next: Record<string, unknown> = { ...record };

  for (const key of ["output", "error"] as const) {
    const capped = capString(record[key], options);
    if (capped !== record[key]) {
      next[key] = capped;
      changed = true;
    }
  }

  if (Array.isArray(record.content)) {
    const content = record.content.map((part) => {
      if (!part || typeof part !== "object" || (part as { type?: unknown }).type !== "text") return part;
      const text = (part as { text?: unknown }).text;
      const capped = capString(text, options);
      return capped === text ? part : { ...(part as object), text: capped };
    });
    if (content.some((part, i) => part !== (record.content as unknown[])[i])) {
      next.content = content;
      changed = true;
    }
  }

  return changed ? next : result;
}

/**
 * Wrap every tool's execute so its result is capped before the model sees it.
 * Tools named in `skip` page their own output (read_file) and are left alone.
 */
export function capToolOutputs<T extends ToolSet>(tools: T, options: ToolOutputOptions & { skip?: string[] } = {}): T {
  const skip = new Set(options.skip ?? []);
  const wrapped: ToolSet = {};
  for (const [name, def] of Object.entries(tools)) {
    const execute = (def as { execute?: (...args: unknown[]) => unknown }).execute;
    if (!execute || skip.has(name)) {
      wrapped[name] = def;
      continue;
    }
    wrapped[name] = {
      ...def,
      execute: async (...args: unknown[]) => capToolResult(await execute(...args), options),
    } as typeof def;
  }
  return wrapped as T;
}
