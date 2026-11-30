#!/usr/bin/env node
/**
 * `cortex` launcher for the @cortex-ide/cli npm package.
 *
 * npm installs exactly one of the per-system packages listed in
 * optionalDependencies (each declares its own os/cpu), and this script finds
 * that package's binary and runs it with the same arguments. No postinstall
 * script, so `bun install -g` needs no --trust.
 */
"use strict";

const path = require("path");
const { spawnSync } = require("child_process");

/** npm package that carries the binary for this OS/CPU, or null if there is none. */
function packageFor(platform, arch) {
  if (platform === "darwin" && (arch === "arm64" || arch === "x64")) return `@cortex-ide/cli-darwin-${arch}`;
  if (platform === "linux" && (arch === "arm64" || arch === "x64")) return `@cortex-ide/cli-linux-${arch}`;
  // Windows on ARM runs the x64 build through Windows' own emulation.
  if (platform === "win32" && (arch === "x64" || arch === "arm64")) return "@cortex-ide/cli-windows-x64";
  return null;
}

function binaryName(platform) {
  return platform === "win32" ? "cortex.exe" : "cortex";
}

function main() {
  const pkg = packageFor(process.platform, process.arch);
  if (!pkg) {
    console.error(`Cortex CLI does not support ${process.platform}-${process.arch} yet.`);
    process.exit(1);
  }
  let binary;
  try {
    binary = path.join(path.dirname(require.resolve(`${pkg}/package.json`)), "bin", binaryName(process.platform));
  } catch {
    console.error(
      `Cortex CLI's binary package ${pkg} is missing. Reinstall with optional dependencies enabled:\n` +
        "  npm install -g @cortex-ide/cli\n" +
        "Or install without npm: https://cortex-ide.app/install",
    );
    process.exit(1);
  }
  const result = spawnSync(binary, process.argv.slice(2), { stdio: "inherit" });
  if (result.error) {
    console.error(`Could not start ${binary}: ${result.error.message}`);
    process.exit(1);
  }
  if (result.signal) process.kill(process.pid, result.signal);
  process.exit(result.status ?? 1);
}

module.exports = { packageFor, binaryName };

if (require.main === module) main();
