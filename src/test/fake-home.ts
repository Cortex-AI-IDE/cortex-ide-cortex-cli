/**
 * Point the process at a throwaway home directory for the duration of a test.
 *
 * `os.homedir()` reads `HOME` on Linux and macOS, so this sets it and hands the
 * returned function to `afterEach` so the previous value comes back even when a
 * test throws. A test that only sets the variable inline leaves the real home
 * directory in place for anything that reads it later in the same file.
 */
const HOME_VARS = ["HOME"] as const;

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
