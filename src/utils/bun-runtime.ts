/**
 * Cortex is a Bun program, not a Node program. This module exists because the
 * failure mode was silent and confusing: `node dist/index.js` died with
 * ERR_IMPORT_ATTRIBUTE_MISSING (or ERR_UNKNOWN_BUILTIN_MODULE for
 * `bun:sqlite`) before any of our own code could explain the problem.
 *
 * Keep this file free of Bun-only imports, so the entry point can load it
 * under either runtime.
 */

/** Oldest Bun we build, release and test against. */
export const REQUIRED_BUN_VERSION = "1.2.0";

type BunProbe = { Bun?: unknown };

/** True when the current process is Bun. Takes the probe as a parameter so the
 * check itself is unit-testable off-runtime. */
export function isBunRuntime(hasBun: boolean = typeof (globalThis as BunProbe).Bun !== "undefined"): boolean {
  return hasBun;
}

/** The message shown instead of a stack trace when someone runs us on Node. */
export function bunRequiredMessage(): string {
  return [
    "",
    "Cortex CLI runs on Bun, not Node.",
    "",
    `Node cannot load it: the agent links Bun's built-in SQLite driver (bun:sqlite)`,
    "and the runtime APIs that ship with it.",
    "",
    "  Install Bun:  curl -fsSL https://bun.sh/install | bash",
    `                (Windows: irm https://bun.sh/install.ps1 | iex)   Bun ${REQUIRED_BUN_VERSION}+`,
    "  Then run:     bunx @cortex-ide/cli",
    "  Or install a prebuilt binary:",
    "                curl -fsSL https://cortex-ide.app/install | bash",
    "",
    "  From a checkout: bun dist/index.js",
    "",
  ].join("\n");
}

/**
 * Exits with `bunRequiredMessage()` when the runtime is wrong. Called by the
 * entry point before the CLI (and therefore `bun:sqlite`) is imported.
 */
export function assertBunRuntime(
  options: { hasBun?: boolean; write?: (text: string) => void; exit?: (code: number) => void } = {},
): void {
  const { hasBun, write, exit } = options;
  if (isBunRuntime(hasBun)) return;
  (write ?? ((text: string) => process.stderr.write(text)))(bunRequiredMessage());
  (exit ?? ((code: number) => process.exit(code)))(1);
}
