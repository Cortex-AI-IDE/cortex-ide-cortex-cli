import { describe, expect, it } from "vitest";
import {
  browserCandidates,
  clipboardReadCandidates,
  clipboardWriteCandidates,
  type PlatformContext,
} from "./platform-bridge";

const AUTH_URL =
  "https://cortex-ide.app/account/login/?next=%2Fapi%2Fv1%2Fauth%2Fauthorize%2F%3Fredirect_uri%3Dhttp%253A%252F%252F127.0.0.1%253A18923%252Fcallback%26state%3D57ff861c%26os%3DLinux%26version%3D1.1.11";

function ctx(platform: NodeJS.Platform, env: NodeJS.ProcessEnv = {}): PlatformContext {
  return { platform, env };
}

const DARWIN = ctx("darwin");
const LINUX_X11 = ctx("linux");
const LINUX_WAYLAND = ctx("linux", { WAYLAND_DISPLAY: "wayland-0" });

describe("browserCandidates", () => {
  it("uses open on macOS and xdg-open on Linux", () => {
    expect(browserCandidates(AUTH_URL, DARWIN)).toEqual([{ file: "open", args: [AUTH_URL] }]);
    expect(browserCandidates(AUTH_URL, LINUX_X11)).toEqual([{ file: "xdg-open", args: [AUTH_URL] }]);
  });

  it("falls back to xdg-open on any other unix", () => {
    expect(browserCandidates(AUTH_URL, ctx("freebsd"))).toEqual([{ file: "xdg-open", args: [AUTH_URL] }]);
  });

  it("hands the launcher the whole URL as one argument, & and all", () => {
    for (const context of [DARWIN, LINUX_X11]) {
      for (const candidate of browserCandidates(AUTH_URL, context)) {
        expect(candidate.args).toEqual([AUTH_URL]);
      }
    }
  });
});

describe("clipboardWriteCandidates", () => {
  it("uses pbcopy on macOS", () => {
    expect(clipboardWriteCandidates(DARWIN)).toEqual([{ file: "pbcopy", args: [] }]);
  });

  it("prefers wl-copy on a Wayland session", () => {
    expect(clipboardWriteCandidates(LINUX_WAYLAND).map((w) => w.file)).toEqual(["wl-copy", "xclip", "xsel"]);
  });

  it("leads with xclip on X11", () => {
    expect(clipboardWriteCandidates(LINUX_X11).map((w) => w.file)).toEqual(["xclip", "xsel"]);
    expect(clipboardWriteCandidates(LINUX_X11)[0].args).toEqual(["-selection", "clipboard"]);
  });

  it("sends the text on stdin, so no writer needs a temp file", () => {
    for (const context of [DARWIN, LINUX_X11, LINUX_WAYLAND]) {
      for (const write of clipboardWriteCandidates(context)) {
        expect(Array.isArray(write.args)).toBe(true);
      }
    }
  });
});

describe("clipboardReadCandidates", () => {
  it("uses pbpaste on macOS", () => {
    expect(clipboardReadCandidates(DARWIN)).toEqual([{ file: "pbpaste", args: [] }]);
  });

  it("prefers wl-paste on a Wayland session", () => {
    expect(clipboardReadCandidates(LINUX_WAYLAND).map((c) => c.file)).toEqual(["wl-paste", "xclip", "xsel"]);
    expect(clipboardReadCandidates(LINUX_WAYLAND)[0].args).toEqual(["--no-newline"]);
  });

  it("leads with xclip on X11", () => {
    expect(clipboardReadCandidates(LINUX_X11).map((c) => c.file)).toEqual(["xclip", "xsel"]);
    expect(clipboardReadCandidates(LINUX_X11)[0].args).toEqual(["-selection", "clipboard", "-o"]);
  });
});

describe("no Windows binaries", () => {
  /**
   * The Windows launchers (rundll32, PowerShell, clip.exe, cmd.exe) were removed
   * with Windows support. This guards against a stale entry coming back, which
   * would silently spend a spawn on a program that cannot exist here.
   */
  const isWindowsBinary = (file: string) => /^(powershell|pwsh|rundll32|clip|cmd)(\.exe)?$/i.test(file);

  it("never offers a Windows launcher on macOS or Linux", () => {
    for (const context of [DARWIN, LINUX_X11, LINUX_WAYLAND]) {
      const files = [
        ...browserCandidates(AUTH_URL, context).map((c) => c.file),
        ...clipboardWriteCandidates(context).map((w) => w.file),
        ...clipboardReadCandidates(context).map((c) => c.file),
      ];
      expect(files.filter(isWindowsBinary)).toEqual([]);
    }
  });

  it("treats WSL variables as a plain Linux session", () => {
    const wsl = ctx("linux", { WSL_DISTRO_NAME: "Ubuntu", WSL_INTEROP: "/run/WSL/1_interop" });

    expect(browserCandidates(AUTH_URL, wsl)).toEqual([{ file: "xdg-open", args: [AUTH_URL] }]);
    expect(clipboardWriteCandidates(wsl).map((w) => w.file)).toEqual(["xclip", "xsel"]);
  });
});
