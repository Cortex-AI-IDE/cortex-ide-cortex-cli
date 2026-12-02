import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: [
      {
        // Tests run under Node, which has no `bun:sqlite`; swap in the shim.
        // Production code (bun runtime) never loads this config.
        find: /^bun:sqlite$/,
        replacement: fileURLToPath(new URL("./src/test/shims/bun-sqlite.ts", import.meta.url)),
      },
    ],
  },
  test: {
    // `skills/bundled/**` is vendored third-party skill content. Some skills ship
    // their own `*.test.cjs` helpers written for `node:test`, which vitest cannot
    // load; they belong to the skill, not to this suite.
    exclude: ["dist/**", "node_modules/**", "tmp/**", ".claude/**", ".cursor/**", ".cortex/**", "skills/bundled/**"],
  },
});
