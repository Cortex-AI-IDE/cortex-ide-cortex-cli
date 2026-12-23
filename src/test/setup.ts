import fs from "fs";
import os from "os";
import path from "path";
import { pointHomeAt } from "./fake-home";

/**
 * Give the suite a database of its own.
 *
 * `db.ts` derives its path from `os.homedir()` unless `CORTEX_DB_PATH` says
 * otherwise, and several agent tests open a session store with no override at
 * all. That pointed every test at the developer's real
 * `~/.cortex/cli/cortex.db`: the file's mtime moved on each run, test sessions
 * were written into real history, and a suite that ran while another was running
 * failed with `disk I/O error` because two sqlite connections fought over one
 * file. Vitest sets this up per worker, so parallel files never share a file, and
 * an explicit `CORTEX_DB_PATH` inside a test still wins.
 */
const dbDir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-test-db-"));
process.env.CORTEX_DB_PATH = path.join(dbDir, "cortex.db");

/**
 * Keep every test out of the real OS keyring.
 *
 * Secrets fall back to secrets.json, and the keyring is only tried when it is
 * enabled. On macOS that means an `execFileSync("security", ...)`, which on a CI
 * runner sits behind a keychain the process cannot unlock: the call blocked, the
 * `Test` step stopped dead, and GitHub cancelled the job six hours later with
 * orphaned `security` processes still running.
 *
 * The keyring is now bounded by a timeout, but a test should never depend on the
 * machine's keychain at all: these are unit tests for file behaviour, and a
 * developer's real stored tokens must not leak into them. The four test files
 * that already set this per-test are covered here, and any test that wants the
 * keyring on can still opt in explicitly.
 */
process.env.CORTEX_DISABLE_KEYRING = "1";

/**
 * Start every test file in a throwaway home directory.
 *
 * A test that forgets to redirect its home would otherwise read and write the
 * developer's real `~/.cortex`. Tests that set their own home still win, and
 * restoring brings them back here rather than to the real one.
 */
pointHomeAt(fs.mkdtempSync(path.join(os.tmpdir(), "cortex-test-home-")));
