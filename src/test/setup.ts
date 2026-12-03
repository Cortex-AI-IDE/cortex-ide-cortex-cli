import fs from "fs";
import os from "os";
import path from "path";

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
