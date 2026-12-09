import { describe, expect, it } from "vitest";
import { copyTextToHostClipboard, readTextFromHostClipboard } from "./host-clipboard";
import type { PlatformContext } from "./platform-bridge";

const mac: PlatformContext = { platform: "darwin", env: {} };
const x11: PlatformContext = { platform: "linux", env: {} };
const wayland: PlatformContext = { platform: "linux", env: { WAYLAND_DISPLAY: "wayland-0" } };

/** Text a code-page-limited clipboard would mangle: accents, CJK, Malayalam. */
const UNICODE_TEXT = "caf\u00e9 \u4e2d\u6587 \u0d2e\u0d32\u0d2f\u0d3e\u0d33\u0d02";

describe("copyTextToHostClipboard", () => {
  it("uses pbcopy on macOS", () => {
    expect(copyTextToHostClipboard("hello", { ctx: mac, run: () => ({ status: 0 }) })).toBe(true);
  });

  it("hands the text over on stdin, byte for byte", () => {
    let received: string | undefined;

    copyTextToHostClipboard(UNICODE_TEXT, {
      ctx: mac,
      run: (_file, _args, input) => {
        received = input;
        return { status: 0 };
      },
    });

    expect(received).toBe(UNICODE_TEXT);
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

  it("leads with xclip on X11 and falls back to xsel", () => {
    const calls: string[] = [];

    copyTextToHostClipboard("hello", {
      ctx: x11,
      run: (file) => {
        calls.push(file);
        return { status: file === "xsel" ? 0 : 1 };
      },
    });

    expect(calls).toEqual(["xclip", "xsel"]);
  });

  it("stops at the first writer that works", () => {
    const calls: string[] = [];

    copyTextToHostClipboard("hello", {
      ctx: x11,
      run: (file) => {
        calls.push(file);
        return { status: 0 };
      },
    });

    expect(calls).toEqual(["xclip"]);
  });

  it("returns false when no clipboard tool exists, so the caller can say so", () => {
    expect(copyTextToHostClipboard("hello", { ctx: x11, run: () => ({ status: 1 }) })).toBe(false);
  });

  it("keeps trying when a writer throws instead of returning", () => {
    const calls: string[] = [];

    const copied = copyTextToHostClipboard("hello", {
      ctx: x11,
      run: (file) => {
        calls.push(file);
        if (file === "xclip") throw new Error("spawn xclip ENOENT");
        return { status: 0 };
      },
    });

    expect(copied).toBe(true);
    expect(calls).toEqual(["xclip", "xsel"]);
  });
});

describe("readTextFromHostClipboard", () => {
  it("uses pbpaste on macOS", () => {
    expect(readTextFromHostClipboard({ ctx: mac, run: () => ({ status: 0, stdout: "mac text" }) })).toBe("mac text");
  });

  it("keeps non-ASCII intact", () => {
    const text = readTextFromHostClipboard({ ctx: x11, run: () => ({ status: 0, stdout: UNICODE_TEXT }) });

    expect(text).toBe(UNICODE_TEXT);
  });

  it("reads through wl-paste on Wayland", () => {
    const calls: string[] = [];

    readTextFromHostClipboard({
      ctx: wayland,
      run: (file) => {
        calls.push(file);
        return { status: 0, stdout: "text" };
      },
    });

    expect(calls).toEqual(["wl-paste"]);
  });

  it("falls through to xclip when wl-paste fails", () => {
    const calls: string[] = [];

    const text = readTextFromHostClipboard({
      ctx: wayland,
      run: (file) => {
        calls.push(file);
        return file === "wl-paste" ? { status: 1 } : { status: 0, stdout: "from xclip" };
      },
    });

    expect(text).toBe("from xclip");
    expect(calls).toEqual(["wl-paste", "xclip"]);
  });

  it("returns null when every reader fails", () => {
    expect(readTextFromHostClipboard({ ctx: x11, run: () => ({ status: 1 }) })).toBeNull();
  });

  it("returns null rather than an empty string when a reader prints nothing", () => {
    expect(readTextFromHostClipboard({ ctx: x11, run: () => ({ status: 0, stdout: undefined }) })).toBeNull();
  });
});
