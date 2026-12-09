import { describe, expect, it } from "vitest";
import { describePlatform, resolveShell } from "./shell";

describe("resolveShell", () => {
  it("uses /bin/sh by default", () => {
    const shell = resolveShell({ env: {} });

    expect(shell.file).toBe("/bin/sh");
    expect(shell.label).toBe("sh");
    expect(shell.args("ls -la")).toEqual(["-c", "ls -la"]);
  });

  it("resolves the same shell on macOS and Linux", () => {
    // There is no per-platform search any more: both are /bin/sh.
    for (const platform of ["darwin", "linux"] as const) {
      expect(describePlatform(platform, resolveShell({ env: {} }))).toMatch(/commands run in sh\)$/);
    }
  });

  it("honours CORTEX_SHELL", () => {
    const shell = resolveShell({ env: { CORTEX_SHELL: "/opt/homebrew/bin/zsh" } });

    expect(shell.file).toBe("/opt/homebrew/bin/zsh");
    expect(shell.label).toBe("zsh");
    expect(shell.args("git status")).toEqual(["-c", "git status"]);
  });

  it("ignores a blank CORTEX_SHELL", () => {
    expect(resolveShell({ env: { CORTEX_SHELL: "   " } }).file).toBe("/bin/sh");
  });

  it("never names a Windows shell", () => {
    expect(resolveShell({ env: {} }).file).not.toMatch(/powershell|pwsh|cmd/i);
  });
});

describe("describePlatform", () => {
  it("tells the model the OS and the shell", () => {
    expect(describePlatform("linux", resolveShell({ env: {} }))).toBe("Platform: Linux (commands run in sh)");
    expect(describePlatform("darwin", resolveShell({ env: {} }))).toBe("Platform: macOS (commands run in sh)");
  });

  it("names the override shell", () => {
    const shell = resolveShell({ env: { CORTEX_SHELL: "/bin/bash" } });

    expect(describePlatform("linux", shell)).toBe("Platform: Linux (commands run in bash)");
  });
});
