/**
 * Point the process at a throwaway home directory for the duration of a test.
 *
 * Setting `HOME` alone is a Linux and macOS assumption. `os.homedir()` reads
 * `USERPROFILE` on Windows and never looks at `HOME`, so a test that only sets
 * `HOME` wrote its state to the runner's real home directory and then failed to
 * read it back from the temp one. Four Windows CI failures had exactly that
 * shape, and in each case the code under test was right.
 *
 * Pass every name the platform consults, and hand the returned function to
 * `afterEach` so the previous values come back even when a test throws.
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
