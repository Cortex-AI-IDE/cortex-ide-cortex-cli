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
    process.env.HOME = homeDir;
    restoreHome = () => {
      if (previousHome === undefined) delete process.env.HOME;
      else process.env.HOME = previousHome;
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

  it("redacts a credential that arrives inside an ordinary string value", () => {
    logger = createLogger();
    // The field name says nothing, which is exactly the case key-name
    // redaction missed: the Telegram token rides in the URL path.
    logger.warn({
      event: "telegram_getMe_failed",
      url: "https://api.telegram.org/bot8123456789:AAH4kQx9LmN0pQrStUvWxYz12345abcdE/getMe",
    });
    const entry = lines().at(-1);
    expect(String(entry.url)).not.toContain("AAH4kQx9LmN0pQrStUvWxYz12345abcdE");
    expect(String(entry.url)).toContain("bot[redacted]");
  });

  it("redacts a credential quoted in a fatal error message", () => {
    logger = createLogger();
    logger.fatal("provider_failed", new Error("401 for key sk-abcdefghijklmnopqrstuvwxyz012345"));
    const entry = lines().at(-1);
    expect(String(entry.message)).not.toContain("sk-abcdefghijklmnopqrstuvwxyz012345");
    expect(String(entry.message)).toContain("[redacted]");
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
