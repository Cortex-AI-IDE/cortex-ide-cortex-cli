import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { checkForUpdate, detectInstallChannel, updateCommandFor } from "./update-check";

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

afterEach(() => {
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
      fetchLatest: async () => "1.1.9",
    });
    expect(notice).toEqual({ latest: "1.1.9", command: "cortex update" });
    expect(JSON.parse(fs.readFileSync(cacheFile(dir), "utf8"))).toEqual({ checkedAt: 1000, latest: "1.1.9" });
  });

  it("says nothing when this copy is current or newer", async () => {
    const opts = { homeDir: home(), env: {}, channel: "script" as const, fetchLatest: async () => "1.1.8" };
    expect(await checkForUpdate("1.1.8", opts)).toBeNull();
    expect(await checkForUpdate("1.2.0", { ...opts, homeDir: home() })).toBeNull();
  });

  it("asks GitHub at most once a day", async () => {
    const dir = home();
    const fetchLatest = vi.fn(async () => "1.1.9");
    const opts = { homeDir: dir, env: {}, channel: "script" as const, fetchLatest };
    await checkForUpdate("1.1.8", { ...opts, now: 0 });
    await checkForUpdate("1.1.8", { ...opts, now: DAY - 1 });
    expect(fetchLatest).toHaveBeenCalledTimes(1);
    await checkForUpdate("1.1.8", { ...opts, now: DAY + 1 });
    expect(fetchLatest).toHaveBeenCalledTimes(2);
  });

  it("keeps the last known answer when offline", async () => {
    const dir = home();
    const opts = { homeDir: dir, env: {}, channel: "npm" as const };
    await checkForUpdate("1.1.8", { ...opts, now: 0, fetchLatest: async () => "1.1.9" });
    const notice = await checkForUpdate("1.1.8", {
      ...opts,
      now: DAY + 1,
      fetchLatest: async () => {
        throw new Error("offline");
      },
    });
    expect(notice).toEqual({ latest: "1.1.9", command: "npm install -g @cortex-ide/cli@latest" });
  });

  it("is off with CORTEX_NO_UPDATE_CHECK and for source checkouts", async () => {
    const fetchLatest = vi.fn(async () => "9.9.9");
    expect(
      await checkForUpdate("1.1.8", {
        homeDir: home(),
        env: { CORTEX_NO_UPDATE_CHECK: "1" },
        channel: "script",
        fetchLatest,
      }),
    ).toBeNull();
    expect(await checkForUpdate("1.1.8", { homeDir: home(), env: {}, channel: "source", fetchLatest })).toBeNull();
    expect(fetchLatest).not.toHaveBeenCalled();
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
