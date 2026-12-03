import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  checkForUpdate,
  detectInstallChannel,
  fetchServerUpdate,
  runSelfUpdate,
  updateCommandFor,
} from "./update-check";

const homes: string[] = [];
const DAY = 24 * 60 * 60 * 1000;

function home(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-update-check-"));
  homes.push(dir);
  return dir;
}

function cacheFile(dir: string): string {
  return path.join(dir, ".cortex", "cli", "update-check.json");
}

/** The server could not be reached: the caller has to ask GitHub. */
const offline = async () => ({ reachable: false, update: null });

afterEach(() => {
  vi.unstubAllGlobals();
  for (const dir of homes.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("checkForUpdate", () => {
  it("offers the newer release with the command for this install", async () => {
    const dir = home();
    const notice = await checkForUpdate("1.1.8", {
      homeDir: dir,
      env: {},
      channel: "script",
      now: 1000,
      fetchServer: offline,
      fetchLatest: async () => "1.1.9",
    });
    expect(notice).toEqual({ latest: "1.1.9", command: "cortex update" });
    expect(JSON.parse(fs.readFileSync(cacheFile(dir), "utf8"))).toEqual({ checkedAt: 1000, latest: "1.1.9" });
  });

  it("says nothing when this copy is current or newer", async () => {
    const opts = {
      homeDir: home(),
      env: {},
      channel: "script" as const,
      fetchServer: offline,
      fetchLatest: async () => "1.1.8",
    };
    expect(await checkForUpdate("1.1.8", opts)).toBeNull();
    expect(await checkForUpdate("1.2.0", { ...opts, homeDir: home() })).toBeNull();
  });

  it("asks the server before GitHub and uses its version and command", async () => {
    const dir = home();
    const fetchLatest = vi.fn(async () => "9.9.9");
    const fetchServer = vi.fn(async () => ({
      reachable: true,
      update: {
        latest: "1.1.9",
        command: "cortex update",
        url: "https://cortex-ide.app/cli/",
      },
    }));
    const notice = await checkForUpdate("1.1.8", {
      homeDir: dir,
      env: {},
      channel: "script",
      now: 1000,
      fetchServer,
      fetchLatest,
    });
    expect(notice).toEqual({ latest: "1.1.9", command: "cortex update", url: "https://cortex-ide.app/cli/" });
    expect(fetchLatest).not.toHaveBeenCalled();
    expect(JSON.parse(fs.readFileSync(cacheFile(dir), "utf8"))).toEqual({
      checkedAt: 1000,
      latest: "1.1.9",
      command: "cortex update",
      url: "https://cortex-ide.app/cli/",
    });
  });

  it("trusts the server when it says nothing is new", async () => {
    const fetchLatest = vi.fn(async () => "9.9.9");
    const notice = await checkForUpdate("1.1.9", {
      homeDir: home(),
      env: {},
      channel: "script",
      fetchServer: async () => ({ reachable: true, update: null }),
      fetchLatest,
    });
    expect(notice).toBeNull();
    expect(fetchLatest).not.toHaveBeenCalled();
  });

  it("falls back to GitHub when the server is unreachable", async () => {
    const fetchServer = vi.fn(offline);
    const fetchLatest = vi.fn(async () => "1.1.9");
    const notice = await checkForUpdate("1.1.8", {
      homeDir: home(),
      env: {},
      channel: "brew",
      fetchServer,
      fetchLatest,
    });
    expect(fetchServer).toHaveBeenCalledTimes(1);
    expect(notice).toEqual({ latest: "1.1.9", command: "brew upgrade cortex" });
  });

  it("asks GitHub directly when the build tracks a fork", async () => {
    const fetchMock = vi.fn(async () => {
      throw new Error("the Cortex server must not be asked for a fork");
    });
    vi.stubGlobal("fetch", fetchMock);
    const notice = await checkForUpdate("1.1.8", {
      homeDir: home(),
      env: { CORTEX_RELEASES_REPO: "someone/fork" },
      channel: "script",
      fetchLatest: async () => "1.1.9",
    });
    expect(notice).toEqual({ latest: "1.1.9", command: "cortex update" });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("uses a server command that differs from the built-in one", async () => {
    const notice = await checkForUpdate("1.1.8", {
      homeDir: home(),
      env: {},
      channel: "script",
      fetchServer: async () => ({
        reachable: true,
        update: { latest: "1.1.9", command: "curl -fsSL https://cortex-ide.app/install | bash" },
      }),
    });
    expect(notice).toEqual({
      latest: "1.1.9",
      command: "curl -fsSL https://cortex-ide.app/install | bash",
    });
  });

  it("asks at most once a day", async () => {
    const dir = home();
    const fetchServer = vi.fn(async () => ({ reachable: true, update: { latest: "1.1.9" } }));
    const opts = { homeDir: dir, env: {}, channel: "script" as const, fetchServer };
    await checkForUpdate("1.1.8", { ...opts, now: 0 });
    await checkForUpdate("1.1.8", { ...opts, now: DAY - 1 });
    expect(fetchServer).toHaveBeenCalledTimes(1);
    await checkForUpdate("1.1.8", { ...opts, now: DAY + 1 });
    expect(fetchServer).toHaveBeenCalledTimes(2);
  });

  it("keeps the last known answer when everything is offline", async () => {
    const dir = home();
    const opts = { homeDir: dir, env: {}, channel: "npm" as const };
    await checkForUpdate("1.1.8", {
      ...opts,
      now: 0,
      fetchServer: async () => ({
        reachable: true,
        update: { latest: "1.1.9", url: "https://cortex-ide.app/cli/" },
      }),
    });
    const notice = await checkForUpdate("1.1.8", {
      ...opts,
      now: DAY + 1,
      fetchServer: offline,
      fetchLatest: async () => {
        throw new Error("offline");
      },
    });
    expect(notice).toEqual({
      latest: "1.1.9",
      command: "npm install -g @cortex-ide/cli@latest",
      url: "https://cortex-ide.app/cli/",
    });
  });

  it("is off with CORTEX_NO_UPDATE_CHECK and for source checkouts", async () => {
    const fetchServer = vi.fn(async () => ({ reachable: true, update: { latest: "9.9.9" } }));
    const fetchLatest = vi.fn(async () => "9.9.9");
    expect(
      await checkForUpdate("1.1.8", {
        homeDir: home(),
        env: { CORTEX_NO_UPDATE_CHECK: "1" },
        channel: "script",
        fetchServer,
        fetchLatest,
      }),
    ).toBeNull();
    expect(
      await checkForUpdate("1.1.8", { homeDir: home(), env: {}, channel: "source", fetchServer, fetchLatest }),
    ).toBeNull();
    expect(fetchServer).not.toHaveBeenCalled();
    expect(fetchLatest).not.toHaveBeenCalled();
  });
});

describe("fetchServerUpdate", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

  it("asks /api/v1/cli/version/ for this build, OS and channel", async () => {
    const fetchMock = vi.fn(async (_url: string) =>
      ok({
        update_available: true,
        latest_version: "1.1.9",
        command: "cortex update",
        url: "https://cortex-ide.app/cli/",
      }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const answer = await fetchServerUpdate("1.1.8", "script", { CORTEX_SERVER_URL: "https://server.test/" });
    const url = new URL(fetchMock.mock.calls[0][0] as string);
    expect(url.origin + url.pathname).toBe("https://server.test/api/v1/cli/version/");
    expect(url.searchParams.get("current")).toBe("1.1.8");
    expect(url.searchParams.get("os")).toBe(
      process.platform === "win32" ? "windows" : process.platform === "darwin" ? "macos" : "linux",
    );
    expect(url.searchParams.get("channel")).toBe("script");
    expect(answer).toEqual({
      reachable: true,
      update: { latest: "1.1.9", command: "cortex update", url: "https://cortex-ide.app/cli/" },
    });
  });

  it("treats 'nothing new' as an answer, not a failure", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ok({ update_available: false, latest_version: "1.1.8" })),
    );
    expect(await fetchServerUpdate("1.1.8", "script", {})).toEqual({ reachable: true, update: null });
  });

  it("reports an error or an unreachable host as offline so GitHub is asked", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("down", { status: 502 })),
    );
    expect(await fetchServerUpdate("1.1.8", "script", {})).toEqual({ reachable: false, update: null });

    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new Error("ENOTFOUND");
      }),
    );
    expect(await fetchServerUpdate("1.1.8", "script", {})).toEqual({ reachable: false, update: null });
  });

  it("drops a command or url that is not a single sane line", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () =>
        ok({
          update_available: true,
          latest_version: "1.1.9",
          command: "x".repeat(200),
          url: "javascript:alert(1)",
        }),
      ),
    );
    expect(await fetchServerUpdate("1.1.8", "script", {})).toEqual({
      reachable: true,
      update: { latest: "1.1.9", command: undefined, url: undefined },
    });
  });
});

describe("detectInstallChannel", () => {
  it("tells npm, Homebrew, script and source installs apart", () => {
    const dir = home();
    expect(detectInstallChannel("/usr/lib/node_modules/@cortex-ide/cli-linux-x64/bin/cortex", dir)).toBe("npm");
    expect(detectInstallChannel("/opt/homebrew/Cellar/cortex/1.1.8/bin/cortex", dir)).toBe("brew");
    expect(detectInstallChannel("/home/me/.bun/bin/bun", dir)).toBe("source");

    const binary = path.join(dir, ".cortex", "cli", "bin", "cortex");
    fs.mkdirSync(path.dirname(binary), { recursive: true });
    fs.writeFileSync(binary, "");
    fs.writeFileSync(
      path.join(dir, ".cortex", "cli", "install.json"),
      JSON.stringify({
        schemaVersion: 1,
        installMethod: "script",
        version: "1.1.8",
        binaryPath: binary,
        installDir: path.dirname(binary),
        target: "linux-x64",
        assetName: "cortex-linux-x64",
      }),
    );
    expect(detectInstallChannel(binary, dir)).toBe("script");
  });

  it("names each channel's update command", () => {
    expect(updateCommandFor("script")).toBe("cortex update");
    expect(updateCommandFor("brew")).toBe("brew upgrade cortex");
  });
});

describe("runSelfUpdate", () => {
  it("points npm installs at their own update command", async () => {
    const npm = await runSelfUpdate("1.0.0", "npm");
    expect(npm.success).toBe(false);
    expect(npm.message).toContain("npm install -g @cortex-ide/cli@latest");
  });

  it("gives a source checkout the install command instead of a stale 'not configured' note", async () => {
    const result = await runSelfUpdate("1.0.0", "source");
    expect(result.success).toBe(false);
    expect(result.message).toContain("cortex-ide.app/install");
    expect(result.message).not.toContain("not configured");
  });
});
