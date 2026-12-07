import { describe, expect, it } from "vitest";
import { filetypeFor } from "./filetype";

describe("filetypeFor", () => {
  it("maps common source extensions", () => {
    expect(filetypeFor("src/ui/app.tsx")).toBe("tsx");
    expect(filetypeFor("src/agent/agent.ts")).toBe("typescript");
    expect(filetypeFor("scripts/install.sh")).toBe("bash");
    expect(filetypeFor("README.md")).toBe("markdown");
    expect(filetypeFor("pyproject.toml")).toBe("toml");
  });

  it("maps well known file names without an extension", () => {
    expect(filetypeFor("Dockerfile")).toBe("dockerfile");
    expect(filetypeFor("/repo/Makefile")).toBe("make");
    expect(filetypeFor("package.json")).toBe("json");
  });

  it("returns an empty string rather than guessing", () => {
    expect(filetypeFor("notes.unknown-ext")).toBe("");
    expect(filetypeFor("LICENSE")).toBe("");
    expect(filetypeFor("")).toBe("");
  });

  it("is case insensitive and ignores directories", () => {
    expect(filetypeFor("/a/B/Comp.TS")).toBe("typescript");
    expect(filetypeFor("src/dir.with.dot/file")).toBe("");
  });
});
