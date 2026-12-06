import { describe, expect, it, vi } from "vitest";
import { sanitizeTitlePart, setTerminalTitle, terminalTitle } from "./terminal-title";

describe("terminal title", () => {
  it("builds the brand plus folder title", () => {
    expect(terminalTitle("cortex_cli")).toBe("\u001b]0;Cortex CLI — cortex_cli\u0007");
  });

  it("uses the brand alone for an empty folder", () => {
    expect(terminalTitle("")).toBe("\u001b]0;Cortex CLI\u0007");
  });

  it("strips control bytes so a folder name cannot inject a sequence", () => {
    expect(sanitizeTitlePart("bad\u0007name\u001b]0;Hacked\n")).toBe("badname]0;Hacked");
  });

  it("caps a very long folder name", () => {
    expect(sanitizeTitlePart("x".repeat(500)).length).toBe(120);
  });

  it("writes to stdout only on a TTY", () => {
    const write = vi.spyOn(process.stdout, "write").mockImplementation(() => true);
    try {
      setTerminalTitle("project", false);
      expect(write).not.toHaveBeenCalled();
      setTerminalTitle("project", true);
      expect(write).toHaveBeenCalledWith("\u001b]0;Cortex CLI — project\u0007");
    } finally {
      write.mockRestore();
    }
  });
});
