/**
 * Test-only shim for `bun:sqlite`.
 *
 * The suite runs under Node (vitest), which cannot resolve Bun's built-in
 * `bun:sqlite` module. Vitest aliases `bun:sqlite` to this file (see
 * vitest.config.ts); production code keeps importing the real Bun module,
 * because the alias only exists inside the test runner.
 *
 * It implements just the surface that src/storage/db.ts uses, on top of
 * Node's built-in `node:sqlite`.
 */
import { DatabaseSync, type SQLInputValue } from "node:sqlite";

interface QueryResult {
  get(params?: unknown): unknown;
  all(params?: unknown): unknown[];
}

function toArgs(params?: unknown): SQLInputValue[] {
  if (params === undefined || params === null) return [];
  if (Array.isArray(params)) return params as SQLInputValue[];
  return [params as SQLInputValue];
}

export class Database {
  private readonly db: DatabaseSync;

  constructor(filename: string, _options?: { create?: boolean; strict?: boolean }) {
    this.db = new DatabaseSync(filename);
  }

  exec(sql: string): void {
    this.db.exec(sql);
  }

  run(sql: string, params?: unknown): unknown {
    return this.db.prepare(sql).run(...toArgs(params));
  }

  query(sql: string): QueryResult {
    const stmt = this.db.prepare(sql);
    return {
      get: (params?: unknown) => stmt.get(...toArgs(params)),
      all: (params?: unknown) => stmt.all(...toArgs(params)),
    };
  }

  transaction<T>(fn: () => T): () => T {
    return () => {
      this.db.exec("BEGIN");
      try {
        const result = fn();
        this.db.exec("COMMIT");
        return result;
      } catch (error) {
        this.db.exec("ROLLBACK");
        throw error;
      }
    };
  }

  close(): void {
    this.db.close();
  }
}
