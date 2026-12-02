import { describe, expect, it } from "vitest";
import { killTreeCommand } from "./process-control";

describe("killTreeCommand", () => {
  it("uses taskkill with /T and /F on Windows so grandchildren die too", () => {
    const command = killTreeCommand("win32", 4242);

    // Plain child.kill on Windows terminates the shell only, which is how a dev
    // server used to keep the port after a timeout.
    expect(command).toEqual({ file: "taskkill", args: ["/pid", "4242", "/T", "/F"] });
  });

  it("returns null on POSIX so the caller sends a normal signal", () => {
    expect(killTreeCommand("linux", 4242)).toBeNull();
    expect(killTreeCommand("darwin", 4242)).toBeNull();
  });

  it("falls back to a signal when the pid is unknown", () => {
    expect(killTreeCommand("win32", undefined)).toBeNull();
    expect(killTreeCommand("win32", 0)).toBeNull();
  });
});
