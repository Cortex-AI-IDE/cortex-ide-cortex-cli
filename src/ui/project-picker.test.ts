import { describe, expect, it } from "vitest";
import type { RecentProject } from "../storage/workspaces";
import { buildProjectPickerRows, normalizePastedPath } from "./project-picker";

const entries: RecentProject[] = [
  { path: "/home/dev/app", name: "app", lastSeenAt: new Date("2026-01-02T00:00:00Z") },
  { path: "/home/dev/python", name: "python", lastSeenAt: new Date("2026-01-01T00:00:00Z") },
];

describe("buildProjectPickerRows", () => {
  it("lists every recent project when nothing is typed", () => {
    const rows = buildProjectPickerRows(entries, "");
    expect(rows.map((row) => row.path)).toEqual(["/home/dev/app", "/home/dev/python"]);
    expect(rows.every((row) => !row.typed)).toBe(true);
  });

  it("filters by name and by path, case-insensitively", () => {
    expect(buildProjectPickerRows(entries, "PYT").map((row) => row.name)).toEqual(["python", "PYT"]);
    expect(buildProjectPickerRows(entries, "/home/dev/app").map((row) => row.typed)).toEqual([false]);
  });

  it("adds a typed-path row for a folder that was never opened", () => {
    const rows = buildProjectPickerRows(entries, "/home/dev/new-thing");
    expect(rows.at(-1)).toEqual({ path: "/home/dev/new-thing", name: "/home/dev/new-thing", typed: true });
  });

  it("does not duplicate a typed path that already names a listed project", () => {
    const rows = buildProjectPickerRows(entries, "/home/dev/python");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ path: "/home/dev/python", typed: false });
  });

  it("keeps the typed row when the query matches nothing", () => {
    const rows = buildProjectPickerRows(entries, "zzz");
    expect(rows).toEqual([{ path: "zzz", name: "zzz", typed: true }]);
  });

  it("ignores surrounding whitespace", () => {
    expect(buildProjectPickerRows(entries, "   ").every((row) => !row.typed)).toBe(true);
  });
});

describe("normalizePastedPath", () => {
  it("keeps a plain absolute path", () => {
    expect(normalizePastedPath("/home/dev/python")).toBe("/home/dev/python");
  });

  it("keeps a tilde path so the bash tool can expand it", () => {
    expect(normalizePastedPath("~/Desktop/python")).toBe("~/Desktop/python");
  });

  it("strips the quotes file managers wrap around a path", () => {
    expect(normalizePastedPath('"/home/dev/my app"')).toBe("/home/dev/my app");
    expect(normalizePastedPath("'/home/dev/my app'")).toBe("/home/dev/my app");
  });

  it("unescapes shell-escaped spaces from terminal drag and drop", () => {
    expect(normalizePastedPath("/home/dev/my\\ app")).toBe("/home/dev/my app");
  });

  it("turns a file:// URL back into a path", () => {
    expect(normalizePastedPath("file:///home/dev/my%20app")).toBe("/home/dev/my app");
  });

  it("takes the first non-empty line of a multi-line paste", () => {
    expect(normalizePastedPath("\n  /home/dev/app  \n/home/dev/other\n")).toBe("/home/dev/app");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizePastedPath("   /home/dev/app   ")).toBe("/home/dev/app");
  });

  it("rejects empty and binary-looking pastes", () => {
    expect(normalizePastedPath("")).toBeNull();
    expect(normalizePastedPath("   \n  ")).toBeNull();
    expect(normalizePastedPath("\u0000\u0001\u0002")).toBeNull();
  });
});
