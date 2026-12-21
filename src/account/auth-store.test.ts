import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { clearSession, getDeviceId, loadSession, saveSession, sessionPath } from "./auth-store";

const tempDirs: string[] = [];

function makeHome(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-auth-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

const session = { access_token: "access-123", refresh_token: "refresh-456", expires_at: "2030-01-01T00:00:00Z" };

describe("auth store session", () => {
  it("round-trips a session and writes the file 0600", () => {
    const home = makeHome();
    saveSession(session, home);
    expect(loadSession(home)).toEqual({ ...session, user: null });
    expect(fs.statSync(sessionPath(home)).mode & 0o777).toBe(0o600);
  });

  it("returns null for a missing, corrupt, or incomplete session", () => {
    const home = makeHome();
    expect(loadSession(home)).toBeNull();

    fs.mkdirSync(path.dirname(sessionPath(home)), { recursive: true });
    fs.writeFileSync(sessionPath(home), "{not json");
    expect(loadSession(home)).toBeNull();

    fs.writeFileSync(sessionPath(home), JSON.stringify({ access_token: "only-access" }));
    expect(loadSession(home)).toBeNull();

    fs.writeFileSync(sessionPath(home), JSON.stringify({ access_token: "", refresh_token: "r" }));
    expect(loadSession(home)).toBeNull();
  });

  it("clears the session idempotently", () => {
    const home = makeHome();
    saveSession(session, home);
    clearSession(home);
    expect(loadSession(home)).toBeNull();
    expect(() => clearSession(home)).not.toThrow();
  });
});

describe("device id", () => {
  it("creates a stable 32-hex id, written 0600", () => {
    const home = makeHome();
    const id = getDeviceId(home);
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(getDeviceId(home)).toBe(id);
    expect(fs.statSync(path.join(home, ".cortex", "device_id")).mode & 0o777).toBe(0o600);
  });

  it("keeps a valid existing id and regenerates an invalid one", () => {
    const home = makeHome();
    const file = path.join(home, ".cortex", "device_id");
    fs.mkdirSync(path.dirname(file), { recursive: true });

    fs.writeFileSync(file, "existing-valid-id-123");
    expect(getDeviceId(home)).toBe("existing-valid-id-123");

    fs.writeFileSync(file, "!!");
    expect(getDeviceId(home)).toMatch(/^[0-9a-f]{32}$/);
  });
});
