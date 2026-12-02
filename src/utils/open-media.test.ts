import { describe, expect, it } from "vitest";
import { mediaOpenerFor } from "./open-media";

describe("mediaOpenerFor", () => {
  it("uses rundll32 on Windows so no shell re-parses the path", () => {
    const opener = mediaOpenerFor("win32", "C:\\Users\\me\\.cortex\\shot.png");

    // cmd.exe would treat `&` and `^` in a path as syntax; rundll32 takes the
    // path as one argument and never lets a command interpreter near it.
    expect(opener.file).toBe("rundll32.exe");
    expect(opener.args).toEqual(["url.dll,FileProtocolHandler", "C:\\Users\\me\\.cortex\\shot.png"]);
  });

  it("uses wslview under WSL, where xdg-open does not exist", () => {
    expect(mediaOpenerFor("linux", "/home/me/.cortex/shot.png", true)).toEqual({
      file: "wslview",
      args: ["/home/me/.cortex/shot.png"],
    });
  });

  it("uses open on macOS", () => {
    expect(mediaOpenerFor("darwin", "/tmp/shot.png")).toEqual({ file: "open", args: ["/tmp/shot.png"] });
  });

  it("uses xdg-open on Linux and on anything else", () => {
    expect(mediaOpenerFor("linux", "/tmp/shot.png")).toEqual({ file: "xdg-open", args: ["/tmp/shot.png"] });
    expect(mediaOpenerFor("freebsd", "/tmp/shot.png")).toEqual({ file: "xdg-open", args: ["/tmp/shot.png"] });
  });

  it("keeps a path with spaces as a single argument", () => {
    const opener = mediaOpenerFor("darwin", "/Users/me/My Pictures/shot one.png");

    expect(opener.args).toEqual(["/Users/me/My Pictures/shot one.png"]);
  });
});
