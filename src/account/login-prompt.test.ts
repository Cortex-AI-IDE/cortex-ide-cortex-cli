import { describe, expect, it } from "vitest";
import { loginPromptLines } from "./login-prompt";

const URL =
  "https://cortex-ide.app/account/login/?next=%2Fapi%2Fv1%2Fauth%2Fauthorize%2F%3Fredirect_uri%3Dhttp%253A%252F%252F127.0.0.1%253A18923%252Fcallback%26state%3D57ff861c%26os%3DLinux%26version%3D1.1.11";

describe("loginPromptLines", () => {
  it("says the link is on the clipboard when the browser opened", () => {
    const text = loginPromptLines(URL, { opened: true, copied: true }).join("\n");

    expect(text).toContain("Opening your browser");
    expect(text).toContain("clipboard");
  });

  it("says plainly that no browser could be opened, instead of pretending", () => {
    const lines = loginPromptLines(URL, { opened: false, copied: true });

    expect(lines[0]).toContain("Could not open a browser");
    expect(lines.join("\n")).toContain("Paste");
  });

  it("points at the printed link when the clipboard is unavailable too", () => {
    expect(loginPromptLines(URL, { opened: false, copied: false }).join("\n")).toContain(URL);
  });

  it("always prints the link and ends on the Waiting line the TUI flushes on", () => {
    for (const [opened, copied] of [
      [true, true],
      [false, true],
      [false, false],
    ] as const) {
      const lines = loginPromptLines(URL, { opened, copied });

      expect(lines.join("\n")).toContain(URL);
      expect(lines.at(-1)?.startsWith("Waiting")).toBe(true);
    }
  });

  it("adds a clickable link only when the caller asks for one", () => {
    const plain = loginPromptLines(URL, { opened: false, copied: false }).join("\n");
    const clickable = loginPromptLines(URL, { opened: false, copied: false, clickable: true }).join("\n");

    expect(plain).not.toContain("\u001b]8;;");
    expect(clickable).toContain("\u001b]8;;");
  });
});
