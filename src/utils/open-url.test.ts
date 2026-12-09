import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { openUrl } from "./open-url";
import type { PlatformContext } from "./platform-bridge";

const linuxDesktop: PlatformContext = { platform: "linux", env: { DISPLAY: ":0" } };
const mac: PlatformContext = { platform: "darwin", env: {} };

interface FakeHandle extends EventEmitter {
  unref: () => void;
}

/**
 * A launcher that reports one outcome. `exit: 0` means it handed the URL to a
 * browser and quit; `exit: 4` means it started, could not find a handler, and
 * failed; no exit at all means it is still running (the browser case).
 */
function launcher(options: { exit?: number | null; missing?: boolean; exitAfterMs?: number }): FakeHandle {
  const handle: FakeHandle = Object.assign(new EventEmitter(), { unref: () => {} });
  queueMicrotask(() => {
    if (options.missing) {
      handle.emit("error", Object.assign(new Error("spawn ENOENT"), { code: "ENOENT" }));
      return;
    }
    handle.emit("spawn");
    if (options.exit !== undefined) {
      setTimeout(() => handle.emit("exit", options.exit, null), options.exitAfterMs ?? 1);
    }
  });
  return handle;
}

describe("openUrl", () => {
  it("uses xdg-open on Linux and open on macOS", async () => {
    const spawned: string[] = [];
    const spawnFn = (candidate: { file: string }) => {
      spawned.push(candidate.file);
      return launcher({ exit: 0 });
    };

    expect(await openUrl("https://cortex-ide.app/x", { ctx: linuxDesktop, exitGraceMs: 20, spawnFn })).toBe(true);
    expect(await openUrl("https://cortex-ide.app/x", { ctx: mac, exitGraceMs: 20, spawnFn })).toBe(true);

    expect(spawned).toEqual(["xdg-open", "open"]);
  });

  it("treats a launcher that starts and exits non-zero as a failure", async () => {
    // xdg-open on a Linux desktop with no default browser: it starts, finds
    // nothing, and exits 4. Reporting that as "browser opened" is what left the
    // user waiting for a sign-in that could never arrive.
    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: linuxDesktop,
      exitGraceMs: 20,
      spawnFn: () => launcher({ exit: 4 }),
    });

    expect(opened).toBe(false);
  });

  it("counts a launcher still running when the grace ends as opened", async () => {
    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: linuxDesktop,
      exitGraceMs: 20,
      spawnFn: () => launcher({}),
    });

    expect(opened).toBe(true);
  });

  it("reports false when the launcher is not installed", async () => {
    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: linuxDesktop,
      exitGraceMs: 20,
      spawnFn: () => launcher({ missing: true }),
    });

    expect(opened).toBe(false);
  });

  it("treats a launcher that throws synchronously as missing", async () => {
    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: linuxDesktop,
      exitGraceMs: 20,
      spawnFn: () => {
        throw new Error("EACCES");
      },
    });

    expect(opened).toBe(false);
  });

  it("passes the whole URL to the launcher as one argument", async () => {
    const url = "https://cortex-ide.app/api/v1/auth/authorize/?redirect_uri=http%3A%2F%2F127.0.0.1%3A18923&state=abc";
    const seen: string[][] = [];

    await openUrl(url, {
      ctx: mac,
      exitGraceMs: 20,
      spawnFn: (candidate) => {
        seen.push(candidate.args);
        return launcher({ exit: 0 });
      },
    });

    expect(seen).toEqual([[url]]);
  });
});
