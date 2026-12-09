/**
 * Minimal structured file logger for the CLI.
 *
 * Questions this answers after a silent failure:
 *   1. What failed and when?
 *   2. Which invocation produced it (argv, pid, version)?
 *   3. With --debug, which lifecycle steps ran beforehand?
 *
 * Design constraints:
 * - No dependency on settings/config modules that snapshot os.homedir(). The
 *   log path is derived at init time so tests can point it at a temp dir.
 * - Never throws. A read-only home must not stop the CLI from starting.
 * - One JSON object per line with a stable `event` name. No secrets, prompts,
 *   or tool output are ever logged.
 */
import * as fs from "fs";
import * as os from "os";
import * as path from "path";
import { scrubSecrets } from "./scrub";

export type LogLevel = "error" | "warn" | "info" | "debug";

export interface LogEvent {
  event: string;
  [key: string]: unknown;
}

const MAX_FILE_BYTES = 1_000_000;
const SECRET_KEY_PATTERN = /^(api[-_]?key|token|password|secret|authorization|cookie)$/i;

export interface LoggerOptions {
  /** Full path to the log file. Defaults to ~/.cortex/cli/logs/cortex.log. */
  filePath?: string;
  /** Enable debug-level events. Default false. */
  debug?: boolean;
  /** Process argv to record on the start event. */
  argv?: string[];
  /** CLI version to record on the start event. */
  version?: string;
}

export interface Logger {
  readonly filePath: string;
  readonly debugEnabled: boolean;
  error(event: LogEvent): void;
  warn(event: LogEvent): void;
  info(event: LogEvent): void;
  debug(event: LogEvent): void;
  /** Log a caught error with a stable event name and a redacted message. */
  fatal(event: string, err: unknown): void;
}

export function defaultLogFilePath(homeDir: string = os.homedir()): string {
  return path.join(homeDir, ".cortex", "cli", "logs", "cortex.log");
}

/**
 * Redact an event before it is serialized.
 *
 * Two passes, because a secret can arrive either way: a field *named* like a
 * credential is replaced whole, and every remaining string is scrubbed for the
 * shapes that hide inside one (a Telegram token in a URL path, an `sk-` key in
 * a provider error, a token in a query string). Without the second pass a log
 * line like `{ url: "https://api.telegram.org/bot123:AA.../getMe" }` was
 * written verbatim, since the field name `url` says nothing.
 */
function redact(value: unknown, depth = 0): unknown {
  if (depth > 4) return "[truncated]";
  if (typeof value === "string") return scrubSecrets(value);
  if (Array.isArray(value)) return value.slice(0, 20).map((item) => redact(item, depth + 1));
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
      out[key] = SECRET_KEY_PATTERN.test(key) ? "[redacted]" : redact(item, depth + 1);
    }
    return out;
  }
  return value;
}

function errorMessage(err: unknown): string {
  if (err instanceof Error) return scrubSecrets(err.message);
  return scrubSecrets(String(err));
}

function errorStack(err: unknown): string | undefined {
  if (!(err instanceof Error) || !err.stack) return undefined;
  return scrubSecrets(err.stack.split("\n").slice(0, 10).join("\n"));
}

function safeSerialize(event: LogEvent, level: LogLevel, sessionId: string): string {
  const redacted = redact(event) as Record<string, unknown>;
  const record = {
    ts: new Date().toISOString(),
    level,
    session: sessionId,
    pid: process.pid,
    ...redacted,
  };
  try {
    return `${JSON.stringify(record)}\n`;
  } catch {
    return `${JSON.stringify({ ts: record.ts, level, session: sessionId, event: "log_serialize_error" })}\n`;
  }
}

/**
 * Create a logger. Initialization never throws and never writes to stdout or
 * stderr. If the file cannot be opened the returned logger silently no-ops.
 */
export function createLogger(options: LoggerOptions = {}): Logger {
  const filePath = options.filePath ?? process.env.CORTEX_LOG_FILE ?? defaultLogFilePath();
  const debugEnabled = options.debug === true;
  const sessionId = `${process.pid}-${Date.now().toString(36)}`;
  let initialized = false;
  let usable = true;

  const ensureFile = (): boolean => {
    if (initialized) return usable;
    initialized = true;
    try {
      fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
      fs.closeSync(fs.openSync(filePath, "a", 0o600));
      return true;
    } catch {
      usable = false;
      return false;
    }
  };

  const write = (level: LogLevel, event: LogEvent): void => {
    if (!ensureFile()) return;
    if (level === "debug" && !debugEnabled) return;
    try {
      const line = safeSerialize(event, level, sessionId);
      const stat = fs.statSync(filePath);
      if (stat.size + Buffer.byteLength(line) > MAX_FILE_BYTES) {
        // Keep the tail: rename the full file once, then start a fresh one.
        fs.renameSync(filePath, `${filePath}.1`);
      }
      fs.appendFileSync(filePath, line, "utf8");
    } catch {
      usable = false;
    }
  };

  const logger: Logger = {
    filePath,
    debugEnabled,
    error: (event) => write("error", event),
    warn: (event) => write("warn", event),
    info: (event) => write("info", event),
    debug: (event) => write("debug", event),
    fatal: (event, err) => {
      write("error", { event, message: errorMessage(err), stack: errorStack(err) });
    },
  };

  logger.info({ event: "cli_start", argv: options.argv ?? process.argv.slice(2), version: options.version });
  return logger;
}
