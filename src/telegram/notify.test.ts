import { describe, expect, it } from "vitest";
import { CONFLICT_MESSAGE, classifyTelegramError } from "./bridge";
import { ANSWER_CAP, formatRunMessage, inQuietHours, shouldNotify } from "./notify";

const base = {
  enabled: true,
  runStarted: true,
  runFinished: true,
  includeAnswer: true,
  runFailed: true,
  quietHours: { enabled: false, from: "22:00", to: "07:00" },
};
const at = (h: number, m = 0) => new Date(2026, 0, 1, h, m);

describe("run reports", () => {
  it("follows the master switch and each event switch", () => {
    expect(shouldNotify("started", { ...base, enabled: false })).toBe(false);
    expect(shouldNotify("finished", { ...base, runFinished: false })).toBe(false);
    expect(shouldNotify("failed", base)).toBe(true);
  });

  it("stays quiet inside a window, including one across midnight", () => {
    const quiet = { enabled: true, from: "22:00", to: "07:00" };
    expect(inQuietHours(quiet, at(23))).toBe(true);
    expect(inQuietHours(quiet, at(3))).toBe(true);
    expect(inQuietHours(quiet, at(12))).toBe(false);
    expect(inQuietHours({ enabled: true, from: "09:00", to: "17:00" }, at(10))).toBe(true);
    expect(shouldNotify("finished", { ...base, quietHours: quiet }, at(23, 30))).toBe(false);
  });

  it("writes short messages and caps the answer", () => {
    expect(formatRunMessage("started", { prompt: "fix the login bug", project: "app" })).toBe(
      "Run started in app: fix the login bug",
    );
    const done = formatRunMessage("finished", {
      prompt: "x",
      elapsedMs: 80_000,
      answer: "a".repeat(5000),
      includeAnswer: true,
    });
    expect(done).toContain("in 1m 20s");
    expect(done.length).toBeLessThan(ANSWER_CAP + 200);
    expect(formatRunMessage("failed", { prompt: "x", error: "boom" })).toBe("Run failed: boom");
  });
});

describe("telegram errors", () => {
  it("explains a second program polling the same bot", () => {
    expect(
      classifyTelegramError(
        new Error("Call to 'getUpdates' failed! (409: Conflict: terminated by other getUpdates request)"),
      ),
    ).toEqual({
      state: "conflict",
      message: CONFLICT_MESSAGE,
    });
    expect(classifyTelegramError({ error_code: 401, message: "Unauthorized" }).state).toBe("bad-token");
    expect(classifyTelegramError(new Error("socket hang up")).state).toBe("stopped");
  });
});
