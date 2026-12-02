import { EventEmitter } from "node:events";
import { describe, expect, it } from "vitest";
import { openUrl } from "./open-url";
import type { PlatformContext } from "./platform-bridge";

const WSL_VERSION = "Linux version 5.15.90.1-microsoft-standard-WSL2";

const wsl: PlatformContext = { platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" }, procVersion: WSL_VERSION };
const linuxDesktop: PlatformContext = {
  platform: "linux",
  env: { DISPLAY: ":0" },
  procVersion: "Linux version 6.8 generic",
};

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
  it("stops at the first launcher that actually starts", async () => {
    const spawned: string[] = [];

    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: wsl,
      exitGraceMs: 20,
      spawnFn: (candidate) => {
        spawned.push(candidate.file);
        return launcher({ exit: 0 });
      },
    });

    expect(opened).toBe(true);
    expect(spawned).toEqual(["wslview"]);
  });

  it("falls through to the Windows bridge when wslview is not installed", async () => {
    const spawned: string[] = [];

    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: wsl,
      exitGraceMs: 20,
      spawnFn: (candidate) => {
        spawned.push(candidate.file);
        return candidate.file === "wslview" ? launcher({ missing: true }) : launcher({ exit: 0 });
      },
    });

    expect(opened).toBe(true);
    expect(spawned).toEqual(["wslview", "rundll32.exe"]);
  });

  it("treats a launcher that starts and exits non-zero as a failure", async () => {
    // xdg-open on a Linux desktop with no default browser: it starts, finds
    // nothing, and exits 4. Reporting that as "browser opened" is what left
    // the user waiting five minutes.
    const spawned: string[] = [];

    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: wsl,
      exitGraceMs: 20,
      spawnFn: (candidate) => {
        spawned.push(candidate.file);
        return candidate.file === "wslview" ? launcher({ exit: 4 }) : launcher({ exit: 0 });
      },
    });

    expect(opened).toBe(true);
    expect(spawned).toEqual(["wslview", "rundll32.exe"]);
  });

  it("reports false when the only launcher starts and fails, instead of claiming success", async () => {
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

  it("reports false when no launcher exists at all", async () => {
    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: wsl,
      exitGraceMs: 20,
      spawnFn: () => launcher({ missing: true }),
    });

    expect(opened).toBe(false);
  });

  it("treats a launcher that throws synchronously as missing", async () => {
    const opened = await openUrl("https://cortex-ide.app/x", {
      ctx: wsl,
      exitGraceMs: 20,
      spawnFn: (candidate) => {
        if (candidate.file === "wslview") throw new Error("EACCES");
        return launcher({ exit: 0 });
      },
    });

    expect(opened).toBe(true);
  });
});
