import { describe, expect, it } from "vitest";
import { copyTextToHostClipboard, readTextFromHostClipboard } from "./host-clipboard";
import type { PlatformContext } from "./platform-bridge";

const WSL_VERSION = "Linux version 5.15.90.1-microsoft-standard-WSL2";

const wsl: PlatformContext = { platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" }, procVersion: WSL_VERSION };
const plainLinux: PlatformContext = { platform: "linux", env: {}, procVersion: "Linux version 6.1 generic" };
const mac: PlatformContext = { platform: "darwin", env: {}, procVersion: "" };

describe("copyTextToHostClipboard", () => {
  it("writes through clip.exe under WSL and reports success", () => {
    const calls: string[] = [];

    const copied = copyTextToHostClipboard("hello", {
      ctx: wsl,
      run: (file) => {
        calls.push(file);
        return { status: file === "clip.exe" ? 0 : 1 };
      },
    });

    expect(copied).toBe(true);
    expect(calls).toEqual(["clip.exe"]);
  });

  it("falls through to xclip when the Windows bridge is unavailable", () => {
    const calls: string[] = [];

    const copied = copyTextToHostClipboard("hello", {
      ctx: wsl,
      run: (file) => {
        calls.push(file);
        return { status: file === "xclip" ? 0 : 1 };
      },
    });

    expect(copied).toBe(true);
    expect(calls).toEqual(["clip.exe", "wl-copy", "xclip"]);
  });

  it("returns false when no clipboard tool exists, so the caller can say so", () => {
    const copied = copyTextToHostClipboard("hello", { ctx: plainLinux, run: () => ({ status: 1 }) });

    expect(copied).toBe(false);
  });

  it("uses pbcopy on macOS", () => {
    const calls: string[] = [];

    copyTextToHostClipboard("hello", {
      ctx: mac,
      run: (file) => {
        calls.push(file);
        return { status: 0 };
      },
    });

    expect(calls).toEqual(["pbcopy"]);
  });
});

describe("readTextFromHostClipboard", () => {
  it("reads through Windows PowerShell under WSL", () => {
    const calls: string[] = [];

    const text = readTextFromHostClipboard({
      ctx: wsl,
      run: (file) => {
        calls.push(file);
        return { status: 0, stdout: "pasted text" };
      },
    });

    expect(text).toBe("pasted text");
    expect(calls).toEqual(["powershell.exe"]);
  });

  it("returns null when every reader fails", () => {
    expect(readTextFromHostClipboard({ ctx: plainLinux, run: () => ({ status: 1 }) })).toBeNull();
  });
});
