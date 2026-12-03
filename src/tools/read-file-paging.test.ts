import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { readFile } from "./file";
import { MAX_BYTES, MAX_LINES } from "./tool-output";

const dirs: string[] = [];
function fixture(content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-read-"));
  dirs.push(dir);
  fs.writeFileSync(path.join(dir, "f.txt"), content);
  return dir;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});
const numbered = (n: number, width = 10) =>
  Array.from({ length: n }, (_, i) => `${i + 1}`.padEnd(width, "x")).join("\n");

describe("readFile paging", () => {
  it("reads a small file whole, as before", () => {
    const cwd = fixture("a\nb\nc");
    expect(readFile("f.txt", cwd).output).toBe("[f.txt: lines 1-3 of 3]\n1 | a\n2 | b\n3 | c");
  });

  it("returns the first MAX_LINES lines of a long file and says where to continue", () => {
    const cwd = fixture(numbered(MAX_LINES + 300));
    const out = readFile("f.txt", cwd).output as string;
    expect(out.startsWith(`[f.txt: lines 1-${MAX_LINES} of ${MAX_LINES + 300}]`)).toBe(true);
    expect(out).toContain(`${MAX_LINES} | `);
    expect(out).not.toContain(`${MAX_LINES + 1} | `);
    expect(out).toContain(`start_line=${MAX_LINES + 1}`);
  });

  it("stops at MAX_BYTES on a wide file", () => {
    const cwd = fixture(numbered(1000, 300));
    const out = readFile("f.txt", cwd).output as string;
    expect(Buffer.byteLength(out)).toBeLessThanOrEqual(MAX_BYTES + 400);
    const last = Number(/lines 1-(\d+) of 1000/.exec(out)?.[1]);
    expect(last).toBeLessThan(1000);
    expect(out).toContain(`start_line=${last + 1}`);
  });

  it("honours an explicit range but still caps it", () => {
    const cwd = fixture(numbered(MAX_LINES * 3));
    expect(readFile("f.txt", cwd, 10, 12).output).toBe(
      `[f.txt: lines 10-12 of ${MAX_LINES * 3}]\n10 | 10xxxxxxxx\n11 | 11xxxxxxxx\n12 | 12xxxxxxxx`,
    );
    const wide = readFile("f.txt", cwd, 1, MAX_LINES * 3).output as string;
    expect(wide).toContain(`lines 1-${MAX_LINES} of ${MAX_LINES * 3}`);
  });
});
