import fs from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { closeDatabase, getDatabase, getDatabasePath, withTransaction } from "./db";

afterEach(() => {
  closeDatabase();
});

describe("storage db", () => {
  it("uses the CORTEX_DB_PATH override so tests never touch the real store", () => {
    expect(process.env.CORTEX_DB_PATH).toBeTruthy();
    const p = getDatabasePath();
    expect(p).toBe(process.env.CORTEX_DB_PATH);
    getDatabase(); // the file is created on open, not by getDatabasePath
    expect(fs.existsSync(p)).toBe(true);
  });

  it("opens, migrates, and runs CRUD through prepare", () => {
    const db = getDatabase();
    db.exec("CREATE TABLE IF NOT EXISTS db_test_kv (k TEXT PRIMARY KEY, v TEXT)");
    db.prepare("INSERT OR REPLACE INTO db_test_kv (k, v) VALUES (?, ?)").run("a", "1");
    expect(db.prepare("SELECT v FROM db_test_kv WHERE k = ?").get("a")).toEqual({ v: "1" });
    expect(db.prepare("SELECT k FROM db_test_kv ORDER BY k").all()).toEqual([{ k: "a" }]);
  });

  it("withTransaction commits the work", () => {
    getDatabase().exec("CREATE TABLE IF NOT EXISTS db_test_tx (n INTEGER)");
    withTransaction((db) => {
      db.prepare("INSERT INTO db_test_tx (n) VALUES (?)").run(7);
    });
    expect(getDatabase().prepare("SELECT n FROM db_test_tx").get()).toEqual({ n: 7 });
  });

  it("caches the connection and closeDatabase is idempotent", () => {
    const first = getDatabase();
    expect(getDatabase()).toBe(first);
    closeDatabase();
    expect(() => closeDatabase()).not.toThrow();
  });
});
