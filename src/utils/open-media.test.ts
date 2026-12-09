import { describe, expect, it } from "vitest";
import { mediaOpenerFor } from "./open-media";

describe("mediaOpenerFor", () => {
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

  it("never reaches for a Windows launcher", () => {
    for (const platform of ["darwin", "linux"] as const) {
      expect(mediaOpenerFor(platform, "/tmp/shot.png").file).not.toMatch(/rundll32|powershell|wslview/i);
    }
  });
});
