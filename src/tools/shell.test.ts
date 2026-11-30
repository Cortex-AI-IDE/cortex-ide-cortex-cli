import { describe, expect, it } from "vitest";
import { describePlatform, resolveShell } from "./shell";

const winEnv = {
  ProgramFiles: "C:\\Program Files",
  SystemRoot: "C:\\Windows",
  Path: "C:\\Windows\\System32;C:\\Program Files\\PowerShell\\7",
};

describe("resolveShell", () => {
  it("keeps /bin/sh on macOS and Linux", () => {
    for (const platform of ["darwin", "linux"] as const) {
      const shell = resolveShell({ platform, env: {} });
      expect(shell.file).toBe("/bin/sh");
      expect(shell.args("ls -la")).toEqual(["-c", "ls -la"]);
    }
  });

  it("prefers Git Bash on Windows", () => {
    const gitBash = "C:\\Program Files\\Git\\bin\\bash.exe";
    const shell = resolveShell({ platform: "win32", env: winEnv, exists: (f) => f === gitBash });
    expect(shell).toMatchObject({ kind: "bash", file: gitBash, label: "Git Bash" });
    expect(shell.args("git status")).toEqual(["-c", "git status"]);
  });

  it("skips WSL's System32 bash.exe launcher", () => {
    const wsl = "C:\\Windows\\System32\\bash.exe";
    const pwsh = "C:\\Program Files\\PowerShell\\7\\pwsh.exe";
    const shell = resolveShell({ platform: "win32", env: winEnv, exists: (f) => f === wsl || f === pwsh });
    expect(shell).toMatchObject({ kind: "powershell", file: pwsh, label: "PowerShell" });
    expect(shell.args("Get-ChildItem")).toEqual(["-NoProfile", "-NonInteractive", "-Command", "Get-ChildItem"]);
  });

  it("falls back to Windows PowerShell when nothing else is installed", () => {
    const shell = resolveShell({ platform: "win32", env: winEnv, exists: () => false });
    expect(shell).toMatchObject({ kind: "powershell", file: "powershell.exe", label: "Windows PowerShell" });
  });

  it("honours CORTEX_SHELL", () => {
    const bash = resolveShell({
      platform: "win32",
      env: { ...winEnv, CORTEX_SHELL: "D:\\msys64\\usr\\bin\\bash.exe" },
    });
    expect(bash).toMatchObject({ kind: "bash", file: "D:\\msys64\\usr\\bin\\bash.exe" });
    const pwsh = resolveShell({ platform: "win32", env: { ...winEnv, CORTEX_SHELL: "pwsh.exe" } });
    expect(pwsh.kind).toBe("powershell");
  });
});

describe("describePlatform", () => {
  it("tells the model the OS and the shell", () => {
    expect(describePlatform("linux", resolveShell({ platform: "linux" }))).toBe("Platform: Linux (commands run in sh)");
    const ps = resolveShell({ platform: "win32", env: winEnv, exists: () => false });
    expect(describePlatform("win32", ps)).toBe(
      "Platform: Windows (commands run in Windows PowerShell; write PowerShell commands, not bash)",
    );
  });
});
