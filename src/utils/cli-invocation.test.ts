import { describe, expect, it } from "vitest";
import { isCompiledBinaryEntry, resolveCliArgs } from "./cli-invocation";

describe("isCompiledBinaryEntry", () => {
  it("detects the posix bunfs virtual entry", () => {
    expect(isCompiledBinaryEntry("/$bunfs/root/cortex")).toBe(true);
    expect(isCompiledBinaryEntry("/$bunfs/root/index")).toBe(true);
  });

  it("detects the windows bunfs virtual entry with either separator", () => {
    expect(isCompiledBinaryEntry("B:/~BUN/root/cortex")).toBe(true);
    expect(isCompiledBinaryEntry("B:\\~BUN\\root\\cortex.exe")).toBe(true);
    expect(isCompiledBinaryEntry("b:/~bun/root/cortex")).toBe(true);
  });

  it("rejects real script paths", () => {
    expect(isCompiledBinaryEntry("/usr/local/bin/cortex")).toBe(false);
    expect(isCompiledBinaryEntry("/home/user/cortex_cli/src/index.ts")).toBe(false);
    expect(isCompiledBinaryEntry("C:\\Users\\me\\dist\\index.js")).toBe(false);
    expect(isCompiledBinaryEntry("dist/index.js")).toBe(false);
  });
});

describe("resolveCliArgs", () => {
  it("passes the entry script through under a runtime", () => {
    expect(resolveCliArgs("/home/user/cortex_cli/src/index.ts")).toEqual(["/home/user/cortex_cli/src/index.ts"]);
    expect(resolveCliArgs("dist/index.js")).toEqual(["dist/index.js"]);
  });

  it("returns no prefix args for a compiled posix binary", () => {
    // Regression: spawning `execPath /$bunfs/root/cortex daemon` made commander
    // reject the virtual path as an unknown command, so the daemon never started.
    expect(resolveCliArgs("/$bunfs/root/cortex")).toEqual([]);
  });

  it("returns no prefix args for a compiled windows binary", () => {
    expect(resolveCliArgs("B:/~BUN/root/cortex")).toEqual([]);
    expect(resolveCliArgs("B:\\~BUN\\root\\cortex.exe")).toEqual([]);
  });

  it("throws when the entrypoint cannot be resolved", () => {
    expect(() => resolveCliArgs("")).toThrow("Could not resolve the CLI entrypoint.");
  });

  it("falls back to process.argv[1] when no entry is given", () => {
    // Under vitest, argv[1] is the vitest entry script, so it passes through.
    expect(resolveCliArgs()).toEqual([process.argv[1]]);
  });
});
