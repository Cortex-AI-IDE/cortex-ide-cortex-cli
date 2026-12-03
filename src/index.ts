#!/usr/bin/env bun
/**
 * Entry point. It must stay this thin.
 *
 * Every static import below is evaluated before the first line of this file
 * runs, so this module may only reach code that loads under any runtime. The
 * CLI itself links `bun:sqlite`; importing it statically from here made a Node
 * run die with ERR_IMPORT_ATTRIBUTE_MISSING / ERR_UNKNOWN_BUILTIN_MODULE before
 * anything could explain that Cortex needs Bun.
 */
// The explicit `.js` is deliberate and is the one place in this repo that needs
// it: Node must be able to resolve this single specifier to reach the check,
// while Bun resolves it to `bun-runtime.ts` in dev.
import { assertBunRuntime } from "./utils/bun-runtime.js";

assertBunRuntime();

// Imported only after the runtime check passes, so `bun:sqlite` never resolves
// on Node. Bun resolves the extensionless specifier to src/cli.ts (or
// dist/cli.js once built).
await import("./cli");
