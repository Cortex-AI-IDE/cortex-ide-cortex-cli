import fs from "fs";
import os from "os";
import path from "path";
import { describe, expect, it } from "vitest";
import { buildNpmPackages } from "../build-npm-packages";

// The launcher ships as plain CommonJS inside @cortex-ide/cli.
const { packageFor, binaryName } = (await import("./launcher.cjs")) as {
  packageFor: (platform: string, arch: string) => string | null;
  binaryName: (platform: string) => string;
};

describe("npm launcher", () => {
  it("picks the per-system package for every supported OS/CPU", () => {
    expect(packageFor("darwin", "arm64")).toBe("@cortex-ide/cli-darwin-arm64");
    expect(packageFor("darwin", "x64")).toBe("@cortex-ide/cli-darwin-x64");
    expect(packageFor("linux", "x64")).toBe("@cortex-ide/cli-linux-x64");
    expect(packageFor("linux", "arm64")).toBe("@cortex-ide/cli-linux-arm64");
    expect(packageFor("win32", "x64")).toBe("@cortex-ide/cli-windows-x64");
    expect(packageFor("win32", "arm64")).toBe("@cortex-ide/cli-windows-x64");
    expect(packageFor("linux", "ia32")).toBeNull();
    expect(binaryName("win32")).toBe("cortex.exe");
    expect(binaryName("linux")).toBe("cortex");
  });
});

describe("buildNpmPackages", () => {
  it("builds five per-system packages and the launcher package", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-npm-"));
    const assets = path.join(root, "assets");
    for (const key of ["darwin-arm64", "darwin-x64", "linux-x64", "linux-arm64"]) {
      fs.mkdirSync(path.join(assets, `cortex-${key}`), { recursive: true });
      fs.writeFileSync(path.join(assets, `cortex-${key}`, `cortex-${key}`), `bin-${key}`);
    }
    fs.mkdirSync(path.join(assets, "win"), { recursive: true });
    fs.writeFileSync(path.join(assets, "win", "cortex-windows-x64.exe"), "bin-win");

    const out = path.join(root, "out");
    expect(buildNpmPackages("2.0.0", assets, out)).toHaveLength(6);

    const linux = JSON.parse(fs.readFileSync(path.join(out, "cli-linux-arm64", "package.json"), "utf8"));
    expect(linux).toMatchObject({
      name: "@cortex-ide/cli-linux-arm64",
      version: "2.0.0",
      os: ["linux"],
      cpu: ["arm64"],
    });
    expect(fs.readFileSync(path.join(out, "cli-windows-x64", "bin", "cortex.exe"), "utf8")).toBe("bin-win");

    const main = JSON.parse(fs.readFileSync(path.join(out, "cli", "package.json"), "utf8"));
    expect(main.name).toBe("@cortex-ide/cli");
    expect(main.bin).toEqual({ cortex: "bin/cortex.js" });
    expect(Object.keys(main.optionalDependencies)).toHaveLength(5);
    expect(main.scripts).toBeUndefined(); // no postinstall: bun install -g needs no --trust
    fs.rmSync(root, { recursive: true, force: true });
  });

  it("fails loudly when a release binary is missing", () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-npm-"));
    expect(() => buildNpmPackages("2.0.0", root, path.join(root, "out"))).toThrow(/Missing release binary/);
    fs.rmSync(root, { recursive: true, force: true });
  });
});
