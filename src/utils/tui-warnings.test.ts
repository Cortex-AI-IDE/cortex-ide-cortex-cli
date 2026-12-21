import { EventEmitter } from "node:events";
import { describe, expect, it, vi } from "vitest";
import type { LogEvent, Logger } from "./logger";
import { routeProcessWarningsToLog } from "./tui-warnings";

function fakeLogger() {
  const warn = vi.fn<(event: LogEvent) => void>();
  const logger: Logger = {
    filePath: "/tmp/test.log",
    debugEnabled: false,
    error: vi.fn(),
    warn,
    info: vi.fn(),
    debug: vi.fn(),
    fatal: vi.fn(),
  };
  return { logger, warn };
}

describe("routeProcessWarningsToLog", () => {
  it("replaces the default stderr printer with a log listener", () => {
    const emitter = new EventEmitter();
    const stderrPrinter = vi.fn();
    emitter.on("warning", stderrPrinter);
    const { logger, warn } = fakeLogger();

    routeProcessWarningsToLog(logger, emitter);
    emitter.emit(
      "warning",
      Object.assign(new Error("11 resize listeners added to [CliRenderer2]"), { name: "MaxListenersExceededWarning" }),
    );

    expect(stderrPrinter).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledTimes(1);
    const event = warn.mock.calls[0][0];
    expect(event.event).toBe("process_warning");
    expect(event.name).toBe("MaxListenersExceededWarning");
    expect(event.message).toContain("11 resize listeners");
  });

  it("keeps working when no default listener was installed", () => {
    const emitter = new EventEmitter();
    const { logger, warn } = fakeLogger();

    routeProcessWarningsToLog(logger, emitter);
    emitter.emit("warning", new Error("DeprecationWarning: something"));

    expect(warn).toHaveBeenCalledTimes(1);
  });

  it("returns a cleanup that removes the log listener", () => {
    const emitter = new EventEmitter();
    const { logger, warn } = fakeLogger();

    const restore = routeProcessWarningsToLog(logger, emitter);
    restore();
    emitter.emit("warning", new Error("after cleanup"));

    expect(warn).not.toHaveBeenCalled();
    expect(emitter.listenerCount("warning")).toBe(0);
  });
});
