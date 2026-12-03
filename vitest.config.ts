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
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text"],
      reportsDirectory: "coverage",
      // Vendored data and the test shims are not our code to cover.
      exclude: ["**/*.test.ts", "src/test/**", "src/skills/bundled-data.ts", "**/*.d.ts"],
      // A ratchet, not a target: set just under the current numbers so a change
      // that lowers coverage fails the build instead of quietly eroding it.
      // Raise these whenever the real numbers climb (see `bun run test:coverage`).
      thresholds: {
        statements: 59,
        branches: 49,
        functions: 63,
        lines: 60,
      },
    },
  },
});
