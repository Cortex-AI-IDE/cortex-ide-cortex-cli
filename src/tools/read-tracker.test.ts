import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ReadTracker, UNCHANGED_READ_NOTE } from "./read-tracker";

const dirs: string[] = [];
function file(content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-reads-"));
  dirs.push(dir);
  const p = path.join(dir, "a.ts");
  fs.writeFileSync(p, content);
  return p;
}
afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("ReadTracker", () => {
  it("lets the first read through and stubs a repeat of the same range", () => {
    const p = file("one\ntwo");
    const t = new ReadTracker();
    expect(t.unchangedNote(p, 1, undefined)).toBeNull();
    t.record(p, 1, undefined);
    expect(t.unchangedNote(p, 1, undefined)).toBe(UNCHANGED_READ_NOTE);
  });

  it("reads again after the file changes", () => {
    const p = file("one");
    const t = new ReadTracker();
    t.record(p, undefined, undefined);
    fs.writeFileSync(p, "one and a longer two");
    expect(t.unchangedNote(p, undefined, undefined)).toBeNull();
  });

  it("treats a different range as a new read", () => {
    const p = file("a\nb\nc");
    const t = new ReadTracker();
    t.record(p, 1, 2);
    expect(t.unchangedNote(p, 2, 3)).toBeNull();
    expect(t.unchangedNote(p, 1, 2)).toBe(UNCHANGED_READ_NOTE);
  });

  it("forgets everything when the earlier results leave the conversation", () => {
    const p = file("a");
    const t = new ReadTracker();
    t.record(p, undefined, undefined);
    t.clear();
    expect(t.unchangedNote(p, undefined, undefined)).toBeNull();
  });

  it("never stubs a file that is missing", () => {
    const t = new ReadTracker();
    expect(t.unchangedNote("/nope/missing.ts", undefined, undefined)).toBeNull();
    t.record("/nope/missing.ts", undefined, undefined);
    expect(t.unchangedNote("/nope/missing.ts", undefined, undefined)).toBeNull();
  });
});

describe("ReadTracker.seedFromHistory", () => {
  const history = (p: string, output: string) => [
    { role: "user", content: "look" },
    {
      role: "assistant",
      content: [{ type: "tool-call", toolCallId: "c1", toolName: "read_file", input: { path: p } }],
    },
    {
      role: "tool",
      content: [
        {
          type: "tool-result",
          toolCallId: "c1",
          toolName: "read_file",
          output: { type: "json", value: { success: true, output } },
        },
      ],
    },
  ];

  it("counts a resumed session's earlier read when the file still reads the same", () => {
    const p = file("a\nb");
    const t = new ReadTracker();
    t.seedFromHistory(history(p, "SAME") as never, () => "SAME");
    expect(t.unchangedNote(p, undefined, undefined)).toBe(UNCHANGED_READ_NOTE);
  });

  it("ignores an earlier read whose output no longer matches (file changed, or the result was cleared)", () => {
    const p = file("a\nb");
    const t = new ReadTracker();
    t.seedFromHistory(history(p, "[Old tool result content cleared]") as never, () => "NOW");
    expect(t.unchangedNote(p, undefined, undefined)).toBeNull();
  });
});
