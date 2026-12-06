/**
 * Run optional startup work after the current tick.
 *
 * The TUI paints its first frame before any of this work begins, so a slow
 * catalog endpoint cannot delay a usable prompt. Errors are swallowed: the
 * built-in catalog is always available.
 */
export function deferStartupTask(task: () => Promise<unknown> | unknown, setTimeoutFn = setTimeout): void {
  setTimeoutFn(() => {
    void Promise.resolve()
      .then(task)
      .catch(() => {});
  }, 0);
}
