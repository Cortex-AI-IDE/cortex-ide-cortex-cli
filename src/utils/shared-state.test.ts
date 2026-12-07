import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  acquireRemoteLock,
  clearSharedProviderKey,
  clearSharedSecret,
  ownsRemoteLock,
  readRemoteLock,
  readSharedPreferences,
  readSharedProviderKey,
  readSharedRemote,
  readSharedSecret,
  readSharedSecrets,
  releaseRemoteLock,
  sharedPaths,
  updateSharedPreferences,
  updateSharedRemote,
  writeSharedProviderKey,
  writeSharedSecret,
} from "./shared-state";

let home = "";
const previous = { home: process.env.CORTEX_HOME, keyring: process.env.CORTEX_DISABLE_KEYRING };

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-shared-"));
  process.env.CORTEX_HOME = home;
  // The test must not touch the real OS keyring.
  process.env.CORTEX_DISABLE_KEYRING = "1";
});

afterEach(() => {
  fs.rmSync(home, { recursive: true, force: true });
  if (previous.home === undefined) delete process.env.CORTEX_HOME;
  else process.env.CORTEX_HOME = previous.home;
  if (previous.keyring === undefined) delete process.env.CORTEX_DISABLE_KEYRING;
  else process.env.CORTEX_DISABLE_KEYRING = previous.keyring;
});

describe("remote.json", () => {
  it("merges a channel and preserves keys it does not understand", () => {
    updateSharedRemote("telegram", { enabled: true, futureField: { keep: 1 } });
    updateSharedRemote("telegram", { approvedUserIds: [42] });

    const saved = JSON.parse(fs.readFileSync(sharedPaths().remote, "utf-8"));
    expect(saved.telegram).toMatchObject({
      enabled: true,
      approvedUserIds: [42],
      futureField: { keep: 1 },
    });
    expect(saved.version).toBe(1);
    expect(readSharedRemote().slack).toEqual({});
  });

  it("removes a key when the patch value is undefined (closing a pairing code)", () => {
    updateSharedRemote("slack", { pairing: { code: "ABCD2345" } });
    updateSharedRemote("slack", { pairing: undefined });
    expect(readSharedRemote().slack?.pairing).toBeUndefined();
  });

  // NTFS has no POSIX permission bits. Windows reports a synthesized 0o666 for
  // every regular file, so this asserts on the OS rather than on writeJsonAtomic
  // (which already requests 0o600 and tolerates chmod failing). Skipped instead
  // of relaxed: the real assertion still runs on Linux, where it means something.
  it.skipIf(process.platform === "win32")("writes mode 0600", () => {
    updateSharedRemote("telegram", { enabled: true });
    const mode = fs.statSync(sharedPaths().remote).mode & 0o777;
    expect(mode).toBe(0o600);
  });
});

describe("secrets.json", () => {
  it("round-trips a token and clears it", () => {
    writeSharedSecret("slack", "botToken", " xoxb-test ");
    writeSharedSecret("slack", "appToken", "xapp-test");
    expect(readSharedSecret("slack", "botToken")).toBe("xoxb-test");
    expect(readSharedSecrets().slack).toMatchObject({ botToken: "xoxb-test", appToken: "xapp-test" });

    clearSharedSecret("slack", "botToken");
    expect(readSharedSecret("slack", "botToken")).toBeUndefined();
    expect(readSharedSecret("slack", "appToken")).toBe("xapp-test");
  });
});

describe("preferences.json", () => {
  it("shares the provider and default model", () => {
    updateSharedPreferences({ provider: "deepseek" });
    updateSharedPreferences({ model: "deepseek-v4-flash" });
    expect(readSharedPreferences()).toMatchObject({
      version: 1,
      provider: "deepseek",
      model: "deepseek-v4-flash",
    });
  });
});

describe("ownership lock", () => {
  it("is first-come: a second app is told who holds it, and release frees it", () => {
    const first = acquireRemoteLock("telegram", "cli");
    expect(first.ok).toBe(true);

    const second = acquireRemoteLock("telegram", "desktop");
    expect(second.ok).toBe(false);
    if (!second.ok) expect(second.holder).toMatchObject({ app: "cli", pid: process.pid });

    // The same process may restart its own bridge.
    expect(acquireRemoteLock("telegram", "cli").ok).toBe(true);
    expect(ownsRemoteLock("telegram", "cli")).toBe(true);

    releaseRemoteLock("telegram", "cli");
    expect(readRemoteLock("telegram")).toBeNull();
    expect(acquireRemoteLock("telegram", "desktop").ok).toBe(true);
  });

  it("reclaims a lock whose process is gone", () => {
    const dir = sharedPaths().locks;
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(dir, "slack.lock"),
      JSON.stringify({
        version: 1,
        channel: "slack",
        app: "desktop",
        pid: 999_999,
        host: os.hostname(),
        boot: "stale",
        acquiredAt: new Date().toISOString(),
      }),
    );
    expect(acquireRemoteLock("slack", "cli").ok).toBe(true);
  });

  it("force takes over a live lock", () => {
    acquireRemoteLock("slack", "desktop");
    expect(acquireRemoteLock("slack", "cli").ok).toBe(false);
    expect(acquireRemoteLock("slack", "cli", { force: true }).ok).toBe(true);
    expect(readRemoteLock("slack")?.app).toBe("cli");
  });
});

describe("provider API keys", () => {
  it("ignores an implausibly short key", () => {
    writeSharedProviderKey("google", "S");
    expect(readSharedProviderKey("google")).toBeUndefined();
  });

  it("shares a model-provider key under the Desktop provider name", () => {
    writeSharedProviderKey("qwen", "sk-qwen-test");

    const secrets = JSON.parse(fs.readFileSync(sharedPaths().secrets, "utf-8"));
    expect(secrets.providers.alibaba).toBe("sk-qwen-test");
    expect(readSharedProviderKey("qwen")).toBe("sk-qwen-test");
    // A provider key never leaks into remote.json.
    if (fs.existsSync(sharedPaths().remote)) {
      expect(fs.readFileSync(sharedPaths().remote, "utf-8")).not.toContain("sk-qwen-test");
    }

    clearSharedProviderKey("qwen");
    expect(readSharedProviderKey("qwen")).toBeUndefined();
  });
});
