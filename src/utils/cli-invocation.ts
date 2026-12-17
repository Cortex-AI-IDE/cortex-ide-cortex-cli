/**
 * Resolves the argument prefix needed to re-invoke this CLI as a child process.
 *
 * Spawn sites use `spawn(process.execPath, [...resolveCliArgs(), ...args])`.
 * Under a runtime (`bun src/index.ts`, `node dist/index.js`) the entry script
 * must be passed as the first argument. In a compiled standalone binary
 * (`bun build --compile`) the executable IS the CLI, and `process.argv[1]` is
 * Bun's virtual entry path (`/$bunfs/root/cortex`, `B:/~BUN/root/...` on
 * Windows). Forwarding that virtual path made the child parse it as a
 * commander command — `error: unknown command '/$bunfs/root/cortex'` — so the
 * schedule daemon, detached headless runs, and background delegations never
 * started from an installed binary.
 */

/** True when the entry path is Bun's virtual filesystem, i.e. a compiled build. */
export function isCompiledBinaryEntry(entry: string): boolean {
  const normalized = entry.replace(/\\/g, "/").toLowerCase();
  return normalized.startsWith("/$bunfs/") || normalized.startsWith("b:/~bun/");
}

/**
 * Arguments to insert between `process.execPath` and the real CLI arguments
 * when spawning a child copy of this CLI. Returns `[entry]` for script runs
 * and `[]` for compiled binaries. Takes the entry as a parameter so it is
 * unit-testable without mutating `process.argv`.
 */
export function resolveCliArgs(entry: string | undefined = process.argv[1]): string[] {
  if (!entry) {
    throw new Error("Could not resolve the CLI entrypoint.");
  }
  if (isCompiledBinaryEntry(entry)) {
    return [];
  }
  return [entry];
}
