import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { assertBunRuntime, bunRequiredMessage, isBunRuntime, REQUIRED_BUN_VERSION } from "./bun-runtime";

describe("isBunRuntime", () => {
  it("detects the runtime from the probe", () => {
    expect(isBunRuntime(true)).toBe(true);
    expect(isBunRuntime(false)).toBe(false);
  });
});

describe("bunRequiredMessage", () => {
  const message = bunRequiredMessage();

  it("says what is wrong in the first line the user reads", () => {
    expect(message).toContain("runs on Bun, not Node");
  });

  it("explains why Node cannot run it", () => {
    expect(message).toContain("bun:sqlite");
  });

  it("gives every install path, not just the one we assume", () => {
    expect(message).toContain("https://bun.sh/install");
    expect(message).toContain("bunx @cortex-ide/cli");
    expect(message).toContain("https://cortex-ide.app/install");
    expect(message).toContain("bun dist/index.js");
    expect(message).toContain(REQUIRED_BUN_VERSION);
  });
});

describe("assertBunRuntime", () => {
  it("stays silent on Bun", () => {
    const writes: string[] = [];
    const exits: number[] = [];
    assertBunRuntime({ hasBun: true, write: (t) => writes.push(t), exit: (c) => exits.push(c) });
    expect(writes).toEqual([]);
    expect(exits).toEqual([]);
  });

  it("explains and exits 1 on Node instead of throwing a module error", () => {
    const writes: string[] = [];
    const exits: number[] = [];
    assertBunRuntime({ hasBun: false, write: (t) => writes.push(t), exit: (c) => exits.push(c) });
    expect(writes.join("")).toContain("runs on Bun, not Node");
    expect(exits).toEqual([1]);
  });
});

describe("entry point", () => {
  const source = readFileSync(fileURLToPath(new URL("../index.ts", import.meta.url)), "utf8");

  it("never statically imports the CLI, or the guard cannot run on Node", () => {
    expect(source).not.toMatch(/^\s*import\s+[^;]*from\s+"\.\/cli"/m);
    expect(source).not.toMatch(/^\s*import\s+"\.\/cli"/m);
  });

  it("checks the runtime before importing the CLI", () => {
    const guard = source.indexOf("assertBunRuntime();");
    const cli = source.indexOf('import("./cli")');
    expect(guard).toBeGreaterThan(-1);
    expect(cli).toBeGreaterThan(guard);
  });
});
