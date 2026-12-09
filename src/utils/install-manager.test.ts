import { createHash } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { pointHomeAt } from "../test/fake-home";
import {
  buildScriptUninstallPlan,
  countedDownloadUrl,
  downloadHeaders,
  getInstallMetadataPath,
  getReleaseTargetForPlatform,
  getScriptInstallContext,
  getScriptInstallDir,
  loadScriptInstallMetadata,
  parseChecksumsFile,
  saveScriptInstallMetadata,
} from "./install-manager";

let tempDirs: string[] = [];
let restoreHome: (() => void) | undefined;

afterEach(() => {
  restoreHome?.();
  restoreHome = undefined;
  for (const dir of tempDirs) fs.rmSync(dir, { recursive: true, force: true });
  tempDirs = [];
});

function createTempDir(prefix: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

describe("getReleaseTargetForPlatform", () => {
  it("maps supported platforms to release asset names", () => {
    expect(getReleaseTargetForPlatform("darwin", "arm64")?.assetName).toBe("cortex-darwin-arm64");
    expect(getReleaseTargetForPlatform("darwin", "x64")?.assetName).toBe("cortex-darwin-x64");
    expect(getReleaseTargetForPlatform("linux", "x64")?.assetName).toBe("cortex-linux-x64");
    expect(getReleaseTargetForPlatform("linux", "arm64")?.assetName).toBe("cortex-linux-arm64");
    expect(getReleaseTargetForPlatform("linux", "ia32")).toBeNull();
    // Windows is a separate product now: this repo ships no asset for it.
    expect(getReleaseTargetForPlatform("win32", "x64")).toBeNull();
    expect(getReleaseTargetForPlatform("win32", "arm64")).toBeNull();
  });
});

describe("parseChecksumsFile", () => {
  it("parses standard and BSD-style checksum entries", () => {
    const checksums = parseChecksumsFile(
      [
        "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa  *cortex-darwin-arm64",
        "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb *cortex-linux-arm64",
      ].join("\n"),
    );
    expect(checksums.get("cortex-darwin-arm64")).toBe(
      "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    expect(checksums.get("cortex-linux-arm64")).toBe(
      "bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
    );
  });
});

describe("script install metadata", () => {
  it("round-trips metadata through write and load", () => {
    const homeDir = createTempDir("cortex-meta-");
    const installDir = getScriptInstallDir(homeDir);
    const metadata = {
      schemaVersion: 1,
      installMethod: "script" as const,
      version: "1.2.3",
      repo: "example/cortex-cli",
      binaryPath: path.join(installDir, "cortex"),
      installDir,
      assetName: "cortex-darwin-arm64",
      target: "darwin-arm64" as const,
      installedAt: "2026-04-03T00:00:00.000Z",
      shellConfigPath: path.join(homeDir, ".zshrc"),
      pathCommand: `export PATH=${installDir}:$PATH`,
    };

    saveScriptInstallMetadata(metadata, homeDir);
    expect(loadScriptInstallMetadata(homeDir)).toEqual(metadata);
    expect(fs.existsSync(getInstallMetadataPath(homeDir))).toBe(true);
  });

  it("returns null when no metadata file exists", () => {
    expect(loadScriptInstallMetadata(createTempDir("cortex-empty-"))).toBeNull();
  });
});

describe("getScriptInstallContext", () => {
  it("returns context when metadata exists", () => {
    const homeDir = createTempDir("cortex-ctx-");
    const installDir = getScriptInstallDir(homeDir);
    const currentTarget = getReleaseTargetForPlatform();
    expect(currentTarget).not.toBeNull();

    saveScriptInstallMetadata(
      {
        schemaVersion: 1,
        installMethod: "script" as const,
        version: "1.2.3",
        repo: "example/cortex-cli",
        binaryPath: path.join(installDir, currentTarget!.binaryName),
        installDir,
        assetName: currentTarget!.assetName,
        target: currentTarget!.key,
        installedAt: "2026-04-03T00:00:00.000Z",
      },
      homeDir,
    );

    const ctx = getScriptInstallContext(homeDir);
    expect(ctx?.metadata.installMethod).toBe("script");
    expect(ctx?.binaryPath).toBe(path.join(installDir, currentTarget!.binaryName));
  });

  it("returns null when no metadata exists", () => {
    expect(getScriptInstallContext(createTempDir("cortex-no-ctx-"))).toBeNull();
  });
});

describe("buildScriptUninstallPlan", () => {
  it("removes the full ~/.cortex/cli directory by default", () => {
    const homeDir = createTempDir("cortex-uninstall-");
    const installDir = getScriptInstallDir(homeDir);
    const currentTarget = getReleaseTargetForPlatform()!;
    fs.mkdirSync(installDir, { recursive: true });

    saveScriptInstallMetadata(
      {
        schemaVersion: 1,
        installMethod: "script" as const,
        version: "1.2.3",
        repo: "example/cortex-cli",
        binaryPath: path.join(installDir, currentTarget.binaryName),
        installDir,
        assetName: currentTarget.assetName,
        target: currentTarget.key,
        installedAt: "2026-04-03T00:00:00.000Z",
      },
      homeDir,
    );

    const plan = buildScriptUninstallPlan({}, homeDir);
    expect(plan?.removePaths).toContain(path.join(homeDir, ".cortex", "cli"));
  });

  it("keeps config and data when requested", () => {
    const homeDir = createTempDir("cortex-keep-");
    const installDir = getScriptInstallDir(homeDir);
    const currentTarget = getReleaseTargetForPlatform()!;
    fs.mkdirSync(installDir, { recursive: true });

    saveScriptInstallMetadata(
      {
        schemaVersion: 1,
        installMethod: "script" as const,
        version: "1.2.3",
        repo: "example/cortex-cli",
        binaryPath: path.join(installDir, currentTarget.binaryName),
        installDir,
        assetName: currentTarget.assetName,
        target: currentTarget.key,
        installedAt: "2026-04-03T00:00:00.000Z",
      },
      homeDir,
    );

    const plan = buildScriptUninstallPlan({ keepConfig: true, keepData: true }, homeDir);
    expect(plan?.removePaths).not.toContain(path.join(homeDir, ".cortex", "cli"));
    expect(plan?.removePaths).toContain(path.join(installDir, currentTarget.binaryName));
  });
});

describe("countedDownloadUrl", () => {
  const repo = "Cortex-AI-IDE/cortex-ide-cortex-cli";

  it("points cortex update at cortex-ide.app with the version and source", () => {
    expect(countedDownloadUrl("cortex-linux-x64", "1.1.11", {}, repo)).toBe(
      "https://cortex-ide.app/cli/download/cortex-linux-x64?v=1.1.11&via=update",
    );
  });

  it("goes straight to GitHub when turned off or for another repository", () => {
    expect(countedDownloadUrl("cortex-linux-x64", "1.1.11", { CORTEX_DOWNLOAD_BASE: "off" }, repo)).toBeNull();
    expect(countedDownloadUrl("cortex-linux-x64", "1.1.11", { CORTEX_DOWNLOAD_BASE: "" }, repo)).toBeNull();
    expect(countedDownloadUrl("cortex-linux-x64", "1.1.11", {}, "someone/fork")).toBeNull();
  });

  it("accepts a custom base", () => {
    expect(
      countedDownloadUrl(
        "cortex-linux-arm64",
        "1.2.0-beta.1",
        { CORTEX_DOWNLOAD_BASE: "http://localhost:8000/cli/download/" },
        repo,
      ),
    ).toBe("http://localhost:8000/cli/download/cortex-linux-arm64?v=1.2.0-beta.1&via=update");
  });
});

describe("downloadHeaders", () => {
  it("sends the CI marker only when CORTEX_CI=1", () => {
    expect(downloadHeaders({})).toEqual({ Accept: "application/octet-stream" });
    expect(downloadHeaders({ CORTEX_CI: "1" })).toEqual({
      Accept: "application/octet-stream",
      "X-Cortex-CI": "1",
    });
    expect(downloadHeaders({ CORTEX_CI: "true" })).toEqual({ Accept: "application/octet-stream" });
  });
});

describe("rate-limited GitHub API", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("falls back to the /releases/latest redirect when the API answers 403", async () => {
    const im = await import("./install-manager");
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, init?: RequestInit) => {
        if (url.endsWith("/releases/latest") && url.includes("api.github.com")) {
          return new Response(JSON.stringify({ message: "API rate limit exceeded" }), { status: 403 });
        }
        if (url.endsWith("/releases/latest") && init?.redirect === "manual") {
          return new Response(null, {
            status: 302,
            headers: {
              location: "https://github.com/Cortex-AI-IDE/cortex-ide-cortex-cli/releases/tag/cortex@1.1.20",
            },
          });
        }
        return new Response("", { status: 404 });
      }),
    );

    expect(await im.fetchLatestReleaseVersion()).toBe("1.1.20");
  });

  it("still returns null when neither the API nor the redirect answers", async () => {
    const im = await import("./install-manager");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 403 })),
    );
    expect(await im.fetchLatestReleaseVersion()).toBeNull();
  });
});

describe("downloadBinary", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("streams the body to disk, reporting progress before the download finishes", async () => {
    const im = await import("./install-manager");
    const dest = path.join(createTempDir("cortex-dl-"), "binary");
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        for (const chunk of ["aaaa", "bbbb", "cccc"]) controller.enqueue(new TextEncoder().encode(chunk));
        controller.close();
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(body, { status: 200 })),
    );

    const seen: number[] = [];
    await im.downloadBinary("https://example.test/binary", dest, {
      onProgress: (p) => seen.push(p.received),
    });

    // More than one tick proves the bytes reached disk while the body was
    // still arriving; a single buffered write would report one tick at the end.
    expect(seen.length).toBeGreaterThan(1);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(seen[seen.length - 1]).toBe(12);
    expect(fs.readFileSync(dest, "utf8")).toBe("aaaabbbbcccc");
  });

  it("fails with a timeout instead of hanging when the stream stalls", async () => {
    const im = await import("./install-manager");
    const dest = path.join(createTempDir("cortex-stall-"), "binary");
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("abc"));
      },
    });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response(stalled, { status: 200 })),
    );

    await expect(im.downloadBinary("https://example.test/binary", dest, { idleTimeoutMs: 60 })).rejects.toThrow(
      /stalled/i,
    );
  });

  it("rejects a non-ok response without writing the destination", async () => {
    const im = await import("./install-manager");
    const dest = path.join(createTempDir("cortex-404-"), "binary");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 404 })),
    );

    await expect(im.downloadBinary("https://example.test/binary", dest)).rejects.toThrow(/404/);
    expect(fs.existsSync(dest)).toBe(false);
  });
});

describe("downloadText", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("times out instead of waiting forever on a server that never answers", async () => {
    const im = await import("./install-manager");
    vi.stubGlobal(
      "fetch",
      vi.fn(() => new Promise<Response>(() => {})),
    );

    await expect(im.downloadText("https://example.test/checksums.txt", 60)).rejects.toThrow(/timed out/i);
  });
});

describe("resolveInstalledVersion", () => {
  it("trusts the binary over install.json, which can claim a version that never landed", async () => {
    const im = await import("./install-manager");
    const homeDir = createTempDir("cortex-version-");
    const installDir = im.getScriptInstallDir(homeDir);
    fs.mkdirSync(installDir, { recursive: true });
    const binaryPath = path.join(installDir, "cortex");
    fs.writeFileSync(binaryPath, "x");
    im.saveScriptInstallMetadata(
      {
        schemaVersion: 1,
        installMethod: "script" as const,
        version: "1.1.22",
        repo: "Cortex-AI-IDE/cortex-ide-cortex-cli",
        binaryPath,
        installDir,
        assetName: "cortex-linux-x64",
        target: "linux-x64",
        installedAt: "2026-12-04T15:10:17.665Z",
      },
      homeDir,
    );

    // The binary reports 1.1.21 while the metadata says 1.1.22: the real install.
    const reported = im.resolveInstalledVersion(homeDir, () => "1.1.21");
    expect(reported).toBe("1.1.21");
  });

  it("falls back to install.json when the binary cannot be run", async () => {
    const im = await import("./install-manager");
    const homeDir = createTempDir("cortex-version-");
    const installDir = im.getScriptInstallDir(homeDir);
    fs.mkdirSync(installDir, { recursive: true });
    const binaryPath = path.join(installDir, "cortex");
    fs.writeFileSync(binaryPath, "x");
    im.saveScriptInstallMetadata(
      {
        schemaVersion: 1,
        installMethod: "script" as const,
        version: "1.1.22",
        repo: "Cortex-AI-IDE/cortex-ide-cortex-cli",
        binaryPath,
        installDir,
        assetName: "cortex-linux-x64",
        target: "linux-x64",
        installedAt: "2026-12-04T15:10:17.665Z",
      },
      homeDir,
    );

    expect(im.resolveInstalledVersion(homeDir, () => null)).toBe("1.1.22");
  });
});

describe("runScriptManagedUpdate", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    vi.doUnmock("os");
    vi.resetModules();
  });

  // No platform skip: the early "already latest" return happens before any
  // platform-specific download or swap code runs.
  it("does not re-download when the binary already reports the latest version", async () => {
    // The failure this guards: a swap failed part-way and left install.json
    // saying 1.1.22 while the binary was 1.1.21. Comparing against the caller's
    // version re-downloaded the whole asset on every attempt. The resolved
    // version is what the binary reports, so the update is a no-op instead.
    const homeDir = createTempDir("cortex-update-");
    vi.resetModules();
    vi.doMock("os", async () => {
      const actual = await vi.importActual<typeof import("os")>("os");
      return { ...actual, default: { ...actual, homedir: () => homeDir }, homedir: () => homeDir };
    });
    vi.stubEnv("CORTEX_RELEASES_REPO", "");
    vi.stubEnv("CORTEX_DOWNLOAD_BASE", undefined);
    const im = await import("./install-manager");
    const target = im.getReleaseTargetForPlatform()!;
    const installDir = im.getScriptInstallDir(homeDir);
    const binaryPath = path.join(installDir, target.binaryName);
    fs.mkdirSync(installDir, { recursive: true });
    fs.writeFileSync(binaryPath, "old");
    im.saveScriptInstallMetadata(
      {
        schemaVersion: 1,
        installMethod: "script" as const,
        version: "1.1.22",
        repo: "Cortex-AI-IDE/cortex-ide-cortex-cli",
        binaryPath,
        installDir,
        assetName: target.assetName,
        target: target.key,
        installedAt: "2026-12-04T15:10:17.665Z",
      },
      homeDir,
    );

    const gh = "https://github.com/Cortex-AI-IDE/cortex-ide-cortex-cli/releases/download/cortex@1.1.22";
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.endsWith("/releases/latest")) {
          return new Response(
            JSON.stringify({
              tag_name: "cortex@1.1.22",
              assets: [
                { name: target.assetName, browser_download_url: `${gh}/${target.assetName}` },
                { name: "checksums.txt", browser_download_url: `${gh}/checksums.txt` },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response("", { status: 404 });
      }),
    );

    const result = await im.runScriptManagedUpdate("1.1.21", { resolveVersion: () => "1.1.22" });

    expect(result.success).toBe(true);
    expect(result.output).toContain("Already on the latest version (1.1.22)");
    // Only the release lookup ran: no binary and no checksums were fetched.
    expect(calls).toEqual([expect.stringContaining("/releases/latest")]);
    expect(fs.readFileSync(binaryPath, "utf8")).toBe("old");
  });

  it("tries the counted download first and falls back to GitHub, still checking the checksum", async () => {
    const homeDir = createTempDir("cortex-update-");
    // runScriptManagedUpdate() calls getScriptInstallContext() with no
    // argument, so it reads os.homedir() at call time. vi.doMock("os") only
    // affects modules imported after it, and the module under test was
    // already loaded at the top of the file, so the mock never took effect:
    // the test wrote metadata to a temp dir but the updater looked in the
    // real home. Point the process env at the temp dir instead, which
    // os.homedir() honors on every platform (see test/fake-home.ts).
    restoreHome = pointHomeAt(homeDir);
    vi.resetModules();
    vi.doMock("os", async () => {
      const actual = await vi.importActual<typeof import("os")>("os");
      return { ...actual, default: { ...actual, homedir: () => homeDir }, homedir: () => homeDir };
    });
    vi.stubEnv("CORTEX_RELEASES_REPO", "");
    vi.stubEnv("CORTEX_DOWNLOAD_BASE", undefined);
    const im = await import("./install-manager");
    const target = im.getReleaseTargetForPlatform()!;
    const installDir = im.getScriptInstallDir(homeDir);
    const binaryPath = path.join(installDir, target.binaryName);
    fs.mkdirSync(installDir, { recursive: true });
    fs.writeFileSync(binaryPath, "old");
    im.saveScriptInstallMetadata(
      {
        schemaVersion: 1,
        installMethod: "script" as const,
        version: "1.1.10",
        repo: "Cortex-AI-IDE/cortex-ide-cortex-cli",
        binaryPath,
        installDir,
        assetName: target.assetName,
        target: target.key,
        installedAt: "2026-12-01T00:00:00.000Z",
      },
      homeDir,
    );

    const newBinary = "new binary";
    const sum = createHash("sha256").update(newBinary).digest("hex");
    const gh = "https://github.com/Cortex-AI-IDE/cortex-ide-cortex-cli/releases/download/cortex@1.1.11";
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        calls.push(url);
        if (url.endsWith("/releases/latest")) {
          return new Response(
            JSON.stringify({
              tag_name: "cortex@1.1.11",
              assets: [
                { name: target.assetName, browser_download_url: `${gh}/${target.assetName}` },
                { name: "checksums.txt", browser_download_url: `${gh}/checksums.txt` },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.startsWith("https://cortex-ide.app/")) return new Response("down", { status: 502 });
        if (url.endsWith("/checksums.txt")) return new Response(`${sum}  ${target.assetName}\n`, { status: 200 });
        if (url.endsWith(`/${target.assetName}`)) return new Response(newBinary, { status: 200 });
        return new Response("", { status: 404 });
      }),
    );

    const result = await im.runScriptManagedUpdate("1.1.10");
    expect(result.success).toBe(true);
    expect(fs.readFileSync(binaryPath, "utf8")).toBe(newBinary);
    const counted = calls.findIndex((u) => u.startsWith("https://cortex-ide.app/cli/download/"));
    const direct = calls.indexOf(`${gh}/${target.assetName}`);
    expect(calls[counted]).toBe(`https://cortex-ide.app/cli/download/${target.assetName}?v=1.1.11&via=update`);
    expect(direct).toBeGreaterThan(counted);
  });
});
