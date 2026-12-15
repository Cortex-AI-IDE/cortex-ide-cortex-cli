import { createTwoFilesPatch } from "diff";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import { dirname, isAbsolute, resolve } from "path";
import { summarizeDiagnostics, syncFileWithLsp } from "../lsp/runtime";
import type { LspDiagnosticFile } from "../lsp/types";
import { MAX_BYTES, MAX_LINES } from "./tool-output";

export interface FileDiff {
  filePath: string;
  additions: number;
  removals: number;
  patch: string;
  isNew: boolean;
}

export interface FileResult {
  success: boolean;
  output: string;
  diff?: FileDiff;
  lspDiagnostics?: LspDiagnosticFile[];
}

function resolvePath(filePath: string, cwd: string): string {
  return isAbsolute(filePath) ? filePath : resolve(cwd, filePath);
}

function computeDiff(filePath: string, before: string, after: string): FileDiff {
  const patch = createTwoFilesPatch(filePath, filePath, before, after, "", "", {
    context: 3,
  });

  let additions = 0;
  let removals = 0;
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) additions++;
    if (line.startsWith("-") && !line.startsWith("---")) removals++;
  }

  return { filePath, additions, removals, patch, isNew: before === "" };
}

/** A single line longer than this is cut, so one minified line cannot fill a page. */
const MAX_LINE_CHARS = 2_000;

export function readFile(filePath: string, cwd: string, startLine?: number, endLine?: number): FileResult {
  try {
    const full = resolvePath(filePath, cwd);
    if (!existsSync(full)) {
      return { success: false, output: `File not found: ${filePath}` };
    }
    const content = readFileSync(full, "utf-8");
    const lines = content.split("\n");
    const totalLines = lines.length;

    const start = Math.max(0, (startLine ?? 1) - 1);
    const requestedEnd = Math.min(totalLines, endLine ?? totalLines);

    // One page at most: MAX_LINES lines or MAX_BYTES bytes. A whole large file
    // used to go into the conversation and be resent with every request.
    const numberedLines: string[] = [];
    let bytes = 0;
    let end = start;
    while (end < requestedEnd && numberedLines.length < MAX_LINES) {
      const row = `${end + 1} | ${lines[end]}`;
      const rowBytes = Buffer.byteLength(row, "utf8") + 1;
      if (numberedLines.length > 0 && bytes + rowBytes > MAX_BYTES) break;
      numberedLines.push(row.length > MAX_LINE_CHARS ? `${row.slice(0, MAX_LINE_CHARS)}… (line cut)` : row);
      bytes += rowBytes;
      end++;
    }

    const header = `[${filePath}: lines ${start + 1}-${end} of ${totalLines}]`;
    const more =
      end < requestedEnd
        ? `\n[more: call read_file with start_line=${end + 1} to continue, or grep for what you need]`
        : "";
    return { success: true, output: `${header}\n${numberedLines.join("\n")}${more}` };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, output: `Failed to read file: ${msg}` };
  }
}

/** True when most line breaks in `text` are CRLF. */
function usesCrlf(text: string): boolean {
  const crlf = text.split("\r\n").length - 1;
  if (crlf === 0) return false;
  const lf = text.split("\n").length - 1;
  return crlf * 2 >= lf;
}

/** Give `text` the file's line breaks. The model writes LF whatever the file uses. */
function matchLineEndings(text: string, crlf: boolean): string {
  const lf = text.replace(/\r\n/g, "\n");
  return crlf ? lf.replace(/\n/g, "\r\n") : lf;
}

export async function writeFile(filePath: string, content: string, cwd: string): Promise<FileResult> {
  try {
    const full = resolvePath(filePath, cwd);
    const before = existsSync(full) ? readFileSync(full, "utf-8") : "";
    const dir = dirname(full);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
    // Rewriting an existing file keeps its line breaks and byte-order mark.
    if (before) {
      content = matchLineEndings(content, usesCrlf(before));
      if (before.startsWith("\uFEFF") && !content.startsWith("\uFEFF")) content = `\uFEFF${content}`;
    }
    writeFileSync(full, content, "utf-8");

    const diff = computeDiff(filePath, before, content);
    const verb = before === "" ? "Created" : "Updated";
    const lspDiagnostics = await syncFileWithLsp(cwd, full, content, true, true).catch(() => [] as LspDiagnosticFile[]);
    const lspSummary = summarizeDiagnostics(lspDiagnostics);
    return {
      success: true,
      output: `${verb} ${filePath} (+${diff.additions} -${diff.removals})${lspSummary ? `\n${lspSummary}` : ""}`,
      diff,
      lspDiagnostics,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, output: `Failed to write file: ${msg}` };
  }
}

export async function editFile(
  filePath: string,
  oldString: string,
  newString: string,
  cwd: string,
): Promise<FileResult> {
  try {
    const full = resolvePath(filePath, cwd);
    if (!existsSync(full)) {
      return { success: false, output: `File not found: ${filePath}` };
    }
    const before = readFileSync(full, "utf-8");
    const crlf = usesCrlf(before);
    oldString = matchLineEndings(oldString, crlf);
    newString = matchLineEndings(newString, crlf);
    const count = before.split(oldString).length - 1;

    if (count === 0) {
      return { success: false, output: `old_string not found in ${filePath}` };
    }
    if (count > 1) {
      return {
        success: false,
        output: `old_string is not unique in ${filePath} (${count} occurrences). Include more surrounding context to make it unique.`,
      };
    }

    // Not String.replace: it reads $$, $& and $' in newString as patterns.
    const at = before.indexOf(oldString);
    const after = before.slice(0, at) + newString + before.slice(at + oldString.length);
    writeFileSync(full, after, "utf-8");

    const diff = computeDiff(filePath, before, after);
    const lspDiagnostics = await syncFileWithLsp(cwd, full, after, true, true).catch(() => [] as LspDiagnosticFile[]);
    const lspSummary = summarizeDiagnostics(lspDiagnostics);
    return {
      success: true,
      output: `Edited ${filePath} (+${diff.additions} -${diff.removals})${lspSummary ? `\n${lspSummary}` : ""}`,
      diff,
      lspDiagnostics,
    };
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    return { success: false, output: `Failed to edit file: ${msg}` };
  }
}
