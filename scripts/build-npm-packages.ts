#!/usr/bin/env bun
/**
 * Build the npm packages for one release, opencode-style:
 *   @cortex-ide/cli-<system>   one per release binary, with os/cpu set so npm
 *                              installs only the matching one
 *   @cortex-ide/cli            the `cortex` launcher plus optionalDependencies
 *                              on all of them
 *
 *   bun scripts/build-npm-packages.ts --version 1.2.0 --assets release-assets --out npm-dist
 *
 * --assets is searched recursively for cortex-<system>[.exe] (the layout
 * actions/download-artifact produces).
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const SCOPE = "@cortex-ide";
const SYSTEMS = [
  { key: "darwin-arm64", os: "darwin", cpu: "arm64" },
  { key: "darwin-x64", os: "darwin", cpu: "x64" },
  { key: "linux-x64", os: "linux", cpu: "x64" },
  { key: "linux-arm64", os: "linux", cpu: "arm64" },
  { key: "windows-x64", os: "win32", cpu: "x64" },
] as const;

const COMMON = {
  license: "MIT",
  homepage: "https://cortex-ide.app",
  description: "Cortex CLI, a BYOK AI coding agent for the terminal",
};

function findFile(dir: string, name: string): string | null {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      const hit = findFile(full, name);
      if (hit) return hit;
    } else if (entry.name === name) {
      return full;
    }
  }
  return null;
}

function writeJson(file: string, data: unknown): void {
  fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

export function buildNpmPackages(version: string, assetsDir: string, outDir: string): string[] {
  fs.rmSync(outDir, { recursive: true, force: true });
  const built: string[] = [];

  for (const system of SYSTEMS) {
    const windows = system.os === "win32";
    const asset = findFile(assetsDir, `cortex-${system.key}${windows ? ".exe" : ""}`);
    if (!asset) throw new Error(`Missing release binary for ${system.key} under ${assetsDir}`);
    const dir = path.join(outDir, `cli-${system.key}`);
    fs.mkdirSync(path.join(dir, "bin"), { recursive: true });
    const binary = path.join(dir, "bin", windows ? "cortex.exe" : "cortex");
    fs.copyFileSync(asset, binary);
    fs.chmodSync(binary, 0o755);
    writeJson(path.join(dir, "package.json"), {
      name: `${SCOPE}/cli-${system.key}`,
      version,
      ...COMMON,
      description: `${COMMON.description} (${system.key} binary)`,
      os: [system.os],
      cpu: [system.cpu],
      files: ["bin"],
      preferUnplugged: true,
    });
    built.push(dir);
  }

  const main = path.join(outDir, "cli");
  fs.mkdirSync(path.join(main, "bin"), { recursive: true });
  fs.copyFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "npm", "launcher.cjs"),
    path.join(main, "bin", "cortex.js"),
  );
  fs.chmodSync(path.join(main, "bin", "cortex.js"), 0o755);
  writeJson(path.join(main, "package.json"), {
    name: `${SCOPE}/cli`,
    version,
    ...COMMON,
    bin: { cortex: "bin/cortex.js" },
    files: ["bin"],
    engines: { node: ">=16" },
    optionalDependencies: Object.fromEntries(SYSTEMS.map((s) => [`${SCOPE}/cli-${s.key}`, version])),
  });
  fs.writeFileSync(
    path.join(main, "README.md"),
    "# Cortex CLI\n\n```\nnpm install -g @cortex-ide/cli\ncortex\n```\n\nOther ways to install: https://cortex-ide.app\n",
  );
  built.push(main);
  return built;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const { values } = parseArgs({
    options: { version: { type: "string" }, assets: { type: "string" }, out: { type: "string" } },
  });
  if (!values.version || !values.assets || !values.out) {
    console.error("Usage: bun scripts/build-npm-packages.ts --version X.Y.Z --assets <dir> --out <dir>");
    process.exit(1);
  }
  for (const dir of buildNpmPackages(values.version, values.assets, values.out)) console.log(`built ${dir}`);
}
