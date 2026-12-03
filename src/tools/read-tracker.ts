import fs from "node:fs";
import type { ModelMessage } from "ai";

/**
 * Remembers which file ranges the model has read, so reading an unchanged
 * file again returns a short note instead of the whole file a second time
 * (Cortex Desktop's FILE_UNCHANGED stub). Agents rereading the same file every
 * few steps was one of the quickest ways to fill the window.
 *
 * The agent clears it whenever earlier tool results leave the conversation
 * (compaction, clearing old output, a new session), so the note never points
 * at a copy that is gone.
 */

export const UNCHANGED_READ_NOTE =
  "File unchanged since your last read of this range. The earlier read_file result in this conversation is still current; use it instead of reading again.";

export class ReadTracker {
  private readonly seen = new Map<string, string>();

  private static key(fullPath: string, start?: number, end?: number): string {
    return `${fullPath}\u0000${start ?? 1}\u0000${end ?? ""}`;
  }

  private static signature(fullPath: string): string | null {
    try {
      const stat = fs.statSync(fullPath);
      return `${stat.mtimeMs}:${stat.size}`;
    } catch {
      return null;
    }
  }

  /** The note to return instead of reading, or null when this read must go through. */
  unchangedNote(fullPath: string, start?: number, end?: number): string | null {
    const before = this.seen.get(ReadTracker.key(fullPath, start, end));
    if (!before) return null;
    return before === ReadTracker.signature(fullPath) ? UNCHANGED_READ_NOTE : null;
  }

  record(fullPath: string, start?: number, end?: number): void {
    const signature = ReadTracker.signature(fullPath);
    if (signature) this.seen.set(ReadTracker.key(fullPath, start, end), signature);
  }

  clear(): void {
    this.seen.clear();
  }

  /**
   * Fill the tracker from a resumed session's history. An earlier read counts
   * only when it is still in the history whole and reading the same range now
   * gives exactly the same output, so a changed file or a cleared result is
   * read again. `reread` returns the current read_file output, or undefined.
   */
  seedFromHistory(
    messages: readonly ModelMessage[],
    reread: (path: string, start?: number, end?: number) => string | undefined,
    resolve: (path: string) => string = (path) => path,
  ): void {
    const calls = new Map<string, { path: string; start?: number; end?: number }>();
    for (const message of messages) {
      if (!Array.isArray(message.content)) continue;
      for (const part of message.content as unknown as Record<string, unknown>[]) {
        if (part.type === "tool-call" && part.toolName === "read_file") {
          const input = (part.input ?? {}) as { path?: unknown; start_line?: unknown; end_line?: unknown };
          if (typeof input.path !== "string") continue;
          calls.set(String(part.toolCallId), {
            path: input.path,
            start: typeof input.start_line === "number" ? input.start_line : undefined,
            end: typeof input.end_line === "number" ? input.end_line : undefined,
          });
        } else if (part.type === "tool-result" && part.toolName === "read_file") {
          const call = calls.get(String(part.toolCallId));
          const value = (part.output as { value?: { success?: unknown; output?: unknown } } | undefined)?.value;
          if (!call || value?.success !== true || typeof value.output !== "string") continue;
          if (reread(call.path, call.start, call.end) === value.output) {
            this.record(resolve(call.path), call.start, call.end);
          }
        }
      }
    }
  }
}
