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
    exclude: ["dist/**", "node_modules/**", "tmp/**", ".claude/**", ".cursor/**", ".cortex/**"],
  },
});
