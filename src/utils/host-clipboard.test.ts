import { describe, expect, it } from "vitest";
import { copyTextToHostClipboard, readTextFromHostClipboard } from "./host-clipboard";
import type { PlatformContext } from "./platform-bridge";

const WSL_VERSION = "Linux version 5.15.90.1-microsoft-standard-WSL2";

const wsl: PlatformContext = { platform: "linux", env: { WSL_DISTRO_NAME: "Ubuntu" }, procVersion: WSL_VERSION };
const plainLinux: PlatformContext = { platform: "linux", env: {}, procVersion: "Linux version 6.1 generic" };
const wayland: PlatformContext = {
  platform: "linux",
  env: { WAYLAND_DISPLAY: "wayland-0" },
  procVersion: "Linux version 6.1 generic",
};
const win: PlatformContext = { platform: "win32", env: {}, procVersion: "" };
const mac: PlatformContext = { platform: "darwin", env: {}, procVersion: "" };

/** Text that clip.exe mangles: accented Latin, CJK, and Malayalam. */
const UNICODE_TEXT = "café 中文 മലയാളം";

describe("copyTextToHostClipboard", () => {
  it("writes through PowerShell Set-Clipboard on native Windows", () => {
    const calls: string[] = [];

    const copied = copyTextToHostClipboard("hello", {
      ctx: win,
      run: (file) => {
        calls.push(file);
        return { status: 0 };
      },
      withTempFile: (_contents, use) => use("C:\\Temp\\clipboard.txt"),
    });

    expect(copied).toBe(true);
    expect(calls).toEqual(["powershell.exe"]);
  });

  it("hands Windows a UTF-8 temp file instead of piping through clip.exe", () => {
    let written: string | undefined;
    let script = "";

    copyTextToHostClipboard(UNICODE_TEXT, {
      ctx: win,
      run: (_file, args) => {
        const encoded = args[args.indexOf("-EncodedCommand") + 1] ?? "";
        script = Buffer.from(encoded, "base64").toString("utf16le");
        return { status: 0 };
      },
      withTempFile: (contents, use) => {
        written = contents;
        return use("C:\\Temp\\clipboard.txt");
      },
    });

    // The exact text is what reaches the file, not an OEM-code-page encoding.
    expect(written).toBe(UNICODE_TEXT);
    expect(script).toContain("Set-Clipboard");
    expect(script).toContain("-Encoding UTF8");
    expect(script).toContain("C:\\Temp\\clipboard.txt");
  });

  it("falls back to clip.exe when PowerShell cannot take the text", () => {
    const calls: string[] = [];

    const copied = copyTextToHostClipboard("hello", {
      ctx: win,
      run: (file) => {
        calls.push(file);
        return { status: file === "powershell.exe" ? 1 : 0 };
      },
      withTempFile: (_contents, use) => use("C:\\Temp\\clipboard.txt"),
    });

    expect(copied).toBe(true);
    expect(calls).toEqual(["powershell.exe", "clip.exe"]);
  });

  it("writes through PowerShell first under WSL and reports success", () => {
    const calls: string[] = [];

    const copied = copyTextToHostClipboard("hello", {
      ctx: wsl,
      run: (file) => {
        calls.push(file);
        return { status: file === "powershell.exe" ? 0 : 1 };
      },
      withTempFile: (_contents, use) => use("C:\\Temp\\clipboard.txt"),
    });

    expect(copied).toBe(true);
    expect(calls).toEqual(["powershell.exe"]);
  });

  it("falls through to xclip when the Windows bridge is unavailable", () => {
    const calls: string[] = [];

    const copied = copyTextToHostClipboard("hello", {
      ctx: wsl,
      run: (file) => {
        calls.push(file);
        return { status: file === "xclip" ? 0 : 1 };
      },
      withTempFile: (_contents, use) => use("C:\\Temp\\clipboard.txt"),
    });

    expect(copied).toBe(true);
    expect(calls).toEqual(["powershell.exe", "clip.exe", "wl-copy", "xclip"]);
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

  it("prefers wl-copy on Wayland and falls back to xclip", () => {
    const calls: string[] = [];

    copyTextToHostClipboard("hello", {
      ctx: wayland,
      run: (file) => {
        calls.push(file);
        return { status: file === "xclip" ? 0 : 1 };
      },
    });

    expect(calls).toEqual(["wl-copy", "xclip"]);
  });

  it("removes the temp file even when the write fails", () => {
    let cleaned = false;

    copyTextToHostClipboard("hello", {
      ctx: win,
      run: () => ({ status: 1 }),
      withTempFile: (_contents, use) => {
        cleaned = true;
        return use("C:\\Temp\\clipboard.txt");
      },
    });

    expect(cleaned).toBe(true);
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

  it("asks PowerShell for UTF-8 output so non-ASCII survives the round trip", () => {
    let script = "";

    const text = readTextFromHostClipboard({
      ctx: win,
      run: (_file, args) => {
        const encoded = args[args.indexOf("-EncodedCommand") + 1] ?? "";
        script = Buffer.from(encoded, "base64").toString("utf16le");
        return { status: 0, stdout: UNICODE_TEXT };
      },
    });

    expect(text).toBe(UNICODE_TEXT);
    expect(script).toContain("OutputEncoding");
    expect(script).toContain("Get-Clipboard");
  });

  it("returns null when every reader fails", () => {
    expect(readTextFromHostClipboard({ ctx: plainLinux, run: () => ({ status: 1 }) })).toBeNull();
  });

  it("keeps pbpaste on macOS", () => {
    const calls: string[] = [];

    readTextFromHostClipboard({
      ctx: mac,
      run: (file) => {
        calls.push(file);
        return { status: 0, stdout: "mac text" };
      },
    });

    expect(calls).toEqual(["pbpaste"]);
  });
});
