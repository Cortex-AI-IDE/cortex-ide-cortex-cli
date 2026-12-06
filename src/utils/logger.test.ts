import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLogger, defaultLogFilePath, type Logger } from "./logger";

describe("logger", () => {
  let homeDir: string;
  let restoreHome: () => void;
  let logger: Logger | undefined;
  let logFile: string;

  beforeEach(() => {
    homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-log-test-"));
    const previousHome = process.env.HOME;
    const previousUserProfile = process.env.USERPROFILE;
    process.env.HOME = homeDir;
    process.env.USERPROFILE = homeDir;
    restoreHome = () => {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
      if (previousUserProfile === undefined) delete process.env.USERPROFILE;
      else process.env.USERPROFILE = previousUserProfile;
      fs.rmSync(homeDir, { recursive: true, force: true });
    };
    logFile = path.join(homeDir, ".cortex", "cli", "logs", "cortex.log");
  });

  afterEach(() => {
    logger = undefined;
    restoreHome();
  });

  const lines = () =>
    fs
      .readFileSync(logFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));

  it("uses the expected default path", () => {
    expect(defaultLogFilePath(homeDir)).toBe(logFile);
  });

  it("creates the log directory and writes a structured start event", () => {
    logger = createLogger({ argv: ["--prompt", "hello"], version: "1.2.3" });
    const entries = lines();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      event: "cli_start",
      level: "info",
      argv: ["--prompt", "hello"],
      version: "1.2.3",
    });
    expect(entries[0].ts).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(typeof entries[0].pid).toBe("number");
    expect(typeof entries[0].session).toBe("string");
  });

  it("records errors and their stack traces", () => {
    logger = createLogger();
    logger.fatal("cli_fatal", new Error("boom"));
    const fatal = lines().at(-1);
    expect(fatal).toMatchObject({ event: "cli_fatal", level: "error", message: "boom" });
    expect(fatal.stack).toContain("Error: boom");
  });

  it("redacts secret-looking fields", () => {
    logger = createLogger();
    logger.info({ event: "config", apiKey: "sk-secret", nested: { token: "abc", safe: "ok" } });
    const entry = lines().at(-1);
    expect(entry.apiKey).toBe("[redacted]");
    expect(entry.nested.token).toBe("[redacted]");
    expect(entry.nested.safe).toBe("ok");
  });

  it("skips debug events unless debug is enabled", () => {
    logger = createLogger();
    logger.debug({ event: "quiet" });
    expect(lines()).toHaveLength(1);

    const debugFile = path.join(homeDir, "debug.log");
    const debugLogger = createLogger({ filePath: debugFile, debug: true });
    debugLogger.debug({ event: "loud" });
    const debugEntries = fs
      .readFileSync(debugFile, "utf8")
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    expect(debugEntries.at(-1)).toMatchObject({ event: "loud", level: "debug" });
  });

  it("rotates the file when it grows past the cap", () => {
    logger = createLogger();
    fs.appendFileSync(logFile, `${"x".repeat(1_000_050)}\n`);
    logger.info({ event: "after_rotation" });
    expect(fs.existsSync(`${logFile}.1`)).toBe(true);
    expect(lines()).toHaveLength(1);
    expect(lines()[0].event).toBe("after_rotation");
  });

  it("does not throw when the log path cannot be created", () => {
    const blocker = path.join(homeDir, "not-a-dir");
    fs.writeFileSync(blocker, "block");
    const badPath = path.join(blocker, "logs", "cortex.log");
    logger = createLogger({ filePath: badPath });
    expect(() => logger?.error({ event: "still_alive" })).not.toThrow();
  });
});
