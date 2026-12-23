/**
 * Point the process at a throwaway home directory for the duration of a test.
 *
 * `os.homedir()` reads `HOME` on Linux and macOS but `USERPROFILE` on Windows,
 * so both are set. A suite run on Windows with only `HOME` redirected wrote its
 * Telegram and Slack fixtures into the developer's real `~/.cortex`.
 *
 * Hand the returned function to `afterEach` so the previous values come back
 * even when a test throws.
 */
const HOME_VARS = ["HOME", "USERPROFILE"] as const;

export function pointHomeAt(homeDir: string): () => void {
  const previous = new Map<string, string | undefined>();
  for (const name of HOME_VARS) {
    previous.set(name, process.env[name]);
    process.env[name] = homeDir;
  }

  return () => {
    for (const [name, value] of previous) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
  };
}
