/**
 * Keeps Node/Bun process warnings off the terminal while the TUI owns it.
 *
 * `process.emitWarning` (e.g. MaxListenersExceededWarning from node:events)
 * is printed to stderr by a default `warning` listener. A raw stderr write
 * lands wherever the cursor is — in the TUI that painted a warning straight
 * over the composer. While the interactive UI runs, warnings belong in the
 * log file, not on screen.
 */
import type { Logger } from "./logger";

/** Minimal shape of `process` needed here, so tests can pass a fake emitter. */
export interface WarningEmitter {
  removeAllListeners(event: "warning"): unknown;
  on(event: "warning", listener: (warning: Error) => void): unknown;
  off(event: "warning", listener: (warning: Error) => void): unknown;
}

/**
 * Replace the default stderr warning printer with one that logs instead.
 * Returns a function that removes the log listener (the default printer is
 * not restored — the TUI process exits when it is done with the terminal).
 */
export function routeProcessWarningsToLog(logger: Logger, emitter: WarningEmitter = process): () => void {
  // The default printer is a plain 'warning' listener; dropping it is what
  // actually silences stderr (verified under Bun).
  emitter.removeAllListeners("warning");
  const listener = (warning: Error) => {
    logger.warn({
      event: "process_warning",
      name: warning.name,
      message: warning.message,
      stack: warning.stack,
    });
  };
  emitter.on("warning", listener);
  return () => {
    emitter.off("warning", listener);
  };
}
