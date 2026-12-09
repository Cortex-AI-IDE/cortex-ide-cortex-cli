import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";
import { closeDatabase } from "./db";
import { SessionStore } from "./sessions";

describe("SessionStore recap persistence", () => {
  const originalDbPath = process.env.CORTEX_DB_PATH;
  let tempRoot = "";
  let tempHome = "";
  let tempCwd = "";
  let restoreHome: () => void = () => {};

  beforeEach(() => {
    // The root used to be a fixed path under process.cwd(), and afterEach removed
    // it outright. Two suites running at once therefore shared that parent, and
    // whichever finished a test first deleted the other's database mid-test -
    // four of four concurrent runs failed with "disk I/O error". A unique root
    // per test has nothing to collide with.
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-session-tests-"));
    tempHome = fs.mkdtempSync(path.join(tempRoot, "home-"));
    tempCwd = fs.mkdtempSync(path.join(tempRoot, "cwd-"));
    // The database path is derived from the home directory, so point it at the
    // temp one before anything opens the database.
    restoreHome = pointHomeAt(tempHome);
    vi.spyOn(os, "homedir").mockReturnValue(tempHome);
    // Its own file, not the one the setup file handed out: these tests assert on
    // what is stored, so leftover rows from a sibling test would be a false pass.
    process.env.CORTEX_DB_PATH = path.join(tempHome, "cortex.db");
    closeDatabase();
  });

  afterEach(() => {
    closeDatabase();
    vi.restoreAllMocks();
    if (originalDbPath === undefined) delete process.env.CORTEX_DB_PATH;
    else process.env.CORTEX_DB_PATH = originalDbPath;
    restoreHome();
    fs.rmSync(tempRoot, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("stores and reloads the latest recap metadata with the session", () => {
    const store = new SessionStore(tempCwd);
    const session = store.createSession("grok-4.3", "agent", tempCwd);
    const updatedAt = new Date("2026-04-22T15:00:00.000Z");

    store.setRecap(session.id, {
      text: "Migrated billing sessions to the new schema. Next step is wiring the prompt banner.",
      model: "grok-4.20-non-reasoning",
      updatedAt,
    });

    expect(store.getRequiredSession(session.id).recap).toEqual({
      text: "Migrated billing sessions to the new schema. Next step is wiring the prompt banner.",
      model: "grok-4.20-non-reasoning",
      updatedAt,
    });
  });

  it("clears recap metadata when the recap is removed", () => {
    const store = new SessionStore(tempCwd);
    const session = store.createSession("grok-4.3", "agent", tempCwd);

    store.setRecap(session.id, {
      text: "Temporary recap",
      model: "grok-4.20-non-reasoning",
      updatedAt: new Date("2026-04-22T15:00:00.000Z"),
    });
    store.setRecap(session.id, null);

    expect(store.getRequiredSession(session.id).recap).toBeNull();
  });
});
