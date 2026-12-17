import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";
import { closeDatabase } from "./db";
import { SessionStore } from "./sessions";
import { appendMessages, buildChatEntries } from "./transcript";

describe("message times", () => {
  const originalDbPath = process.env.CORTEX_DB_PATH;
  let tempRoot = "";
  let tempCwd = "";
  let restoreHome: () => void = () => {};

  beforeEach(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-transcript-times-"));
    const tempHome = fs.mkdtempSync(path.join(tempRoot, "home-"));
    tempCwd = fs.mkdtempSync(path.join(tempRoot, "cwd-"));
    restoreHome = pointHomeAt(tempHome);
    vi.spyOn(os, "homedir").mockReturnValue(tempHome);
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

  it("keeps each message's own time when a turn is written in one call", () => {
    const session = new SessionStore(tempCwd).createSession("gpt-4o", "agent", tempCwd);
    const sent = new Date("2026-12-17T10:00:00.000Z");
    const answered = new Date("2026-12-17T10:00:12.400Z");
    appendMessages(
      session.id,
      [
        { role: "user", content: "summarise" },
        { role: "assistant", content: "Done." },
      ],
      [sent, answered],
    );

    const entries = buildChatEntries(session.id);
    expect(entries.map((entry) => entry.timestamp.getTime())).toEqual([sent.getTime(), answered.getTime()]);
  });

  it("stamps messages without a time with the time of writing", () => {
    const session = new SessionStore(tempCwd).createSession("gpt-4o", "agent", tempCwd);
    const before = Date.now();
    appendMessages(session.id, [{ role: "user", content: "hi" }]);
    const [entry] = buildChatEntries(session.id);
    expect(entry?.timestamp.getTime()).toBeGreaterThanOrEqual(before);
  });
});
