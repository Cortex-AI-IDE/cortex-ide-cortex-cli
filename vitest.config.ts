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
    // Points CORTEX_DB_PATH at a throwaway database so no test can open the
    // developer's real ~/.cortex/cli/cortex.db. See the file for why.
    setupFiles: ["./src/test/setup.ts"],
    // `skills/bundled/**` is vendored third-party skill content. Some skills ship
    // their own `*.test.cjs` helpers written for `node:test`, which vitest cannot
    // load; they belong to the skill, not to this suite.
    exclude: ["dist/**", "node_modules/**", "tmp/**", ".claude/**", ".cursor/**", ".cortex/**", "skills/bundled/**"],
    // Several agent tests call `await import("./agent")` inside the test body,
    // because `vi.doMock` has to register before the module loads. That import
    // pulls the whole agent graph, so the first test in such a file spends close
    // to a second on module loading alone and is counted against the timeout.
    // On a loaded machine (CI runner, or a lint and typecheck running next to the
    // suite) that crosses the 5s default: the test fails, and the unfinished
    // recap write then lands in the next test's mock and fails it too. 15s is
    // headroom for loading, not permission for a slow test to hide.
    testTimeout: 15_000,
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
