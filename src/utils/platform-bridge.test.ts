import { describe, expect, it } from "vitest";
import {
  browserCandidates,
  clipboardReadCandidates,
  clipboardWriteCandidates,
  isWsl,
  type PlatformContext,
} from "./platform-bridge";

/**
 * A real authorize URL from a WSL session: the server echoes back os=Linux
 * while the human is looking at a Windows desktop. Every one of these
 * candidates must carry it as a single argv entry, because cmd.exe and
 * PowerShell re-parse their command line and an unquoted `&` would cut the
 * URL in half.
 */
const AUTH_URL =
  "https://cortex-ide.app/account/login/?next=%2Fapi%2Fv1%2Fauth%2Fauthorize%2F%3Fredirect_uri%3Dhttp%253A%252F%252F127.0.0.1%253A18923%252Fcallback%26state%3D57ff861c%26os%3DLinux%26version%3D1.1.11";

const WSL_VERSION = "Linux version 5.15.90.1-microsoft-standard-WSL2 (root@x) (gcc 11) #1 SMP";

function ctx(
  platform: NodeJS.Platform,
  env: NodeJS.ProcessEnv = {},
  procVersion = "Linux version 6.1 generic",
): PlatformContext {
  return { platform, env, procVersion };
}

describe("isWsl", () => {
  it("is true when WSL_DISTRO_NAME is set", () => {
    expect(isWsl(ctx("linux", { WSL_DISTRO_NAME: "Ubuntu" }))).toBe(true);
  });

  it("is true when the kernel version names Microsoft", () => {
    expect(isWsl(ctx("linux", {}, WSL_VERSION))).toBe(true);
  });

  it("is false on a plain Linux machine", () => {
    expect(isWsl(ctx("linux"))).toBe(false);
  });

  it("is false on native Windows even when the variable leaks in", () => {
    expect(isWsl(ctx("win32", { WSL_DISTRO_NAME: "Ubuntu" }))).toBe(false);
  });
});

/** The URL a launcher hands over: plain argv, or the decoded PowerShell command. */
function urlCarried(candidate: { file: string; args: string[] }): string | undefined {
  const i = candidate.args.indexOf("-EncodedCommand");
  if (i < 0) return candidate.args.at(-1);
  const script = Buffer.from(candidate.args[i + 1] ?? "", "base64").toString("utf16le");
  const match = /^Start-Process '((?:[^']|'')*)'$/.exec(script);
  return match?.[1]?.replace(/''/g, "'");
}

/** The authorize link the server hands out, with the `&`s that cmd.exe splits on. */
const AUTHORIZE_URL =
  "https://cortex-ide.app/api/v1/auth/authorize/?redirect_uri=http%3A%2F%2F127.0.0.1%3A18923%2Fcallback&state=806cf02fd0f573b34134272b697df2a1&os=Windows_NT&version=1.1.13";

describe("browserCandidates", () => {
  it("reaches the Windows browser through interop first under WSL, never through cmd.exe", () => {
    const files = browserCandidates(AUTH_URL, ctx("linux", { WSL_DISTRO_NAME: "Ubuntu" }, WSL_VERSION)).map(
      (c) => c.file,
    );

    expect(files).toEqual(["wslview", "rundll32.exe", "powershell.exe", "xdg-open"]);
  });

  it("uses rundll32 on native Windows, then PowerShell, and never cmd", () => {
    const candidates = browserCandidates(AUTHORIZE_URL, ctx("win32"));

    expect(candidates.map((c) => c.file)).toEqual(["rundll32.exe", "powershell.exe"]);
    expect(candidates[0]).toEqual({ file: "rundll32.exe", args: ["url.dll,FileProtocolHandler", AUTHORIZE_URL] });
    expect(candidates.some((c) => /^cmd(\.exe)?$/i.test(c.file))).toBe(false);
  });

  it("uses open on macOS and xdg-open on Linux", () => {
    expect(browserCandidates(AUTH_URL, ctx("darwin"))).toEqual([{ file: "open", args: [AUTH_URL] }]);
    expect(browserCandidates(AUTH_URL, ctx("linux"))).toEqual([{ file: "xdg-open", args: [AUTH_URL] }]);
  });

  it("hands every launcher the whole URL, & and all", () => {
    const contexts = [ctx("linux", { WSL_DISTRO_NAME: "Ubuntu" }), ctx("win32"), ctx("darwin"), ctx("linux")];

    for (const url of [AUTH_URL, AUTHORIZE_URL, "https://example.com/?a=1&b='x'"]) {
      for (const context of contexts) {
        for (const candidate of browserCandidates(url, context)) {
          expect(urlCarried(candidate)).toBe(url);
        }
      }
    }
  });

  it("gives PowerShell a script it cannot re-parse: an encoded command, not the raw URL", () => {
    const ps = browserCandidates(AUTHORIZE_URL, ctx("win32")).find((c) => c.file === "powershell.exe");
    expect(ps?.args).toEqual(["-NoProfile", "-NonInteractive", "-EncodedCommand", expect.any(String)]);
    expect(ps?.args.join(" ")).not.toContain("&");
  });
});

describe("clipboardWriteCandidates", () => {
  /** The PowerShell script a writer hands over, or undefined for a native tool. */
  function scriptOf(writer: { args: (p?: string) => string[] }, tempPath = "/tmp/x.txt"): string | undefined {
    const args = writer.args(tempPath);
    const i = args.indexOf("-EncodedCommand");
    if (i < 0) return undefined;
    return Buffer.from(args[i + 1] ?? "", "base64").toString("utf16le");
  }

  it("writes through PowerShell Set-Clipboard first under WSL", () => {
    const writers = clipboardWriteCandidates(ctx("linux", { WSL_DISTRO_NAME: "Ubuntu" }, WSL_VERSION));

    expect(writers[0].file).toBe("powershell.exe");
    expect(scriptOf(writers[0])).toContain("Set-Clipboard");
    expect(writers.map((w) => w.file)).toContain("wl-copy");
    expect(writers.map((w) => w.file)).toContain("xclip");
  });

  it("prefers Set-Clipboard over clip.exe on native Windows", () => {
    const writers = clipboardWriteCandidates(ctx("win32"));

    expect(writers[0].file).toBe("powershell.exe");
    expect(scriptOf(writers[0])).toContain("Set-Clipboard");
    expect(writers.map((w) => w.file)).toContain("clip.exe");
  });

  it("reads the text as UTF-8, so accents and CJK survive", () => {
    const script = scriptOf(clipboardWriteCandidates(ctx("win32"))[0]) ?? "";

    expect(script).toContain("-Encoding UTF8");
    expect(script).toContain("Get-Content");
  });

  it("quotes a temp path containing a single quote without breaking the script", () => {
    const script = scriptOf(clipboardWriteCandidates(ctx("win32"))[0], "C:\\Temp\\it's.txt") ?? "";

    expect(script).toContain("'C:\\Temp\\it''s.txt'");
  });

  it("uses pbcopy on macOS", () => {
    const writers = clipboardWriteCandidates(ctx("darwin"));

    expect(writers.map((w) => w.file)).toEqual(["pbcopy"]);
    expect(writers[0].transport).toBe("stdin");
  });

  it("prefers wl-copy on a Wayland Linux session", () => {
    expect(clipboardWriteCandidates(ctx("linux", { WAYLAND_DISPLAY: "wayland-0" }))[0].file).toBe("wl-copy");
  });
});

describe("clipboardReadCandidates", () => {
  it("reads through Windows PowerShell first under WSL", () => {
    const first = clipboardReadCandidates(ctx("linux", { WSL_DISTRO_NAME: "Ubuntu" }, WSL_VERSION))[0];

    expect(first.file).toBe("powershell.exe");
    expect(first.args).toContain("-EncodedCommand");
  });

  it("sets UTF-8 output encoding before Get-Clipboard", () => {
    const first = clipboardReadCandidates(ctx("win32"))[0];
    const i = first.args.indexOf("-EncodedCommand");
    const script = Buffer.from(first.args[i + 1] ?? "", "base64").toString("utf16le");

    expect(script).toContain("[Console]::OutputEncoding=[Text.Encoding]::UTF8");
    expect(script).toContain("Get-Clipboard");
  });

  it("keeps pbpaste on macOS", () => {
    expect(clipboardReadCandidates(ctx("darwin")).map((c) => c.file)).toEqual(["pbpaste"]);
  });
});
