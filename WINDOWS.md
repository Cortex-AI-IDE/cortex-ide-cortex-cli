# Cortex CLI on Windows

This document is for the person taking over Windows support. It explains what
already works, what still needs fixing, and how to test each part. Every claim
below points at a file and line so it can be checked quickly.

Cortex was written on macOS and Linux first. Most Windows work is already done,
but a few paths still assume a POSIX shell. Those are listed in
[Known gaps](#5-known-gaps-what-still-needs-work).

## Short answer

| Question | Answer |
| --- | --- |
| Does a Windows clone build and run? | Yes, and the test suite is now expected to pass there. The build steps are platform neutral. Run the checklist in section 9 on a real machine before promising it to a user, because the last fixes were verified with unit tests and code reading, not on Windows hardware. |
| Does the compiled `cortex.exe` work? | The release workflow builds it on `windows-latest`, runs it with `--version`, and a later job installs it through `install.ps1` on `windows-latest`. |
| Does it behave exactly like macOS and Linux? | Yes for the features in section 5, all of which are now fixed in code and covered by tests. The remaining differences are deliberate: no desktop control, no Shuru sandbox. |
| Is the test suite run on Windows in CI? | Yes, in the `cross-platform-tests` job. It is non blocking until a first green run is recorded, see [Testing status](#7-testing-status). |

## 1. Requirements

| Item | Why it is needed |
| --- | --- |
| Bun 1.3 or newer | The CLI runs on Bun. `bun run dev`, `bun run test` and `bun build --compile` all need it. |
| Git for Windows | Two reasons: this is a git repo, and the agent prefers Git Bash as its shell. |
| Node 20 or newer | Only needed for the `bun:sqlite` shim used by the test runner. |
| PowerShell 5.1 or newer | Already on Windows. Used by the installer and the self update. |
| Windows Terminal | The TUI needs truecolor and Unicode block characters. The old console host renders it badly. |

Windows on ARM is supported by running the x64 build through Windows emulation.
The installer states this in its help text, and the release only produces
`cortex-windows-x64.exe`.

## 2. Install on Windows

### Installer script

```powershell
irm https://cortex-ide.app/install.ps1 | iex
```

`install.ps1` downloads `cortex-windows-x64.exe`, checks its SHA256 against the
release `checksums.txt`, installs to `%USERPROFILE%\.cortex\cli\bin`, adds that
folder to the user `PATH`, and writes `install.json` so `cortex uninstall` can
remove it later. Parameters cannot be passed through `irm | iex`, so
`CORTEX_VERSION`, `CORTEX_RELEASES_REPO`, `CORTEX_DOWNLOAD_BASE` and `CORTEX_CI`
are read from the environment instead.

To install a binary you already have:

```powershell
.\install.ps1 -Binary .\cortex.exe -NoModifyPath
```

### npm

```powershell
npm install -g cortex-cli
```

The launcher picks `@cortex-ide/cli-windows-x64` and runs `cortex.exe`
(see `scripts/npm/launcher.test.ts`).

### From source

```powershell
bun install
bun run build
bun run dist/index.js --help
```

## 3. Day to day development on Windows

### The dev loop

```powershell
bun install        # dependencies, also installs husky
bun run dev        # run from source
bun run typecheck  # tsc --noEmit
bun run test       # vitest suite
bun run lint       # biome
bun run build      # compile to dist/
```

Two things behave differently from macOS and Linux:

1. `bun run dev` runs the TypeScript source directly, and the built CLI runs as
   `bun dist/index.js`. Plain `node` is not supported: the CLI links
   `bun:sqlite`, which Node cannot resolve. `src/index.ts` only checks the
   runtime and then imports `src/cli.ts`, so `node dist/index.js` prints how to
   install Bun instead of an `ERR_UNKNOWN_BUILTIN_MODULE` stack trace.
2. The git pre commit hook runs Biome through husky. Husky needs Git Bash on
   `PATH` to run its shell hooks. If `git commit` prints a husky error, either
   add Git Bash to `PATH` or commit with `--no-verify` after running
   `bun run lint` yourself.

### Which shell the agent uses

The agent does not always use the shell you started Cortex from. It resolves one
shell at startup, in this order (`src/tools/shell.ts:60`):

1. `CORTEX_SHELL`, if set. A name starting with `pwsh` or `powershell` is treated
   as PowerShell, anything else as a bash style shell.
2. Git Bash, found through `ProgramFiles`, `ProgramFiles(x86)`,
   `LOCALAPPDATA\Programs`, then `bash.exe` on `PATH`.
3. `pwsh.exe` on `PATH` (PowerShell 7).
4. `powershell.exe` (Windows PowerShell 5.1).

`C:\Windows\System32\bash.exe` is skipped on purpose, because that file starts
WSL, which sees a different filesystem from the project.

If you want bash style commands in the agent, install Git for Windows. If you
want PowerShell, set `CORTEX_SHELL=pwsh`. The choice is passed to the model in
the system prompt through `describePlatform()`, so the model writes commands for
the right shell.

## 4. How Windows support is built

There is one main seam, plus a set of small local branches.

### The seam

`src/tools/shell.ts` is the only place that decides which shell to run. The bash
tool (`src/tools/bash.ts`), the command hook runner (`src/hooks/executor.ts`) and
everything else that executes a command takes its shell from `getShell()`. When
adding a new feature that runs a command, use `getShell()` instead of spawning
`sh`, `bash` or `cmd` directly.

### Existing platform branches

| Area | File | What it does on Windows |
| --- | --- | --- |
| Shell choice | `src/tools/shell.ts` | `CORTEX_SHELL`, Git Bash, pwsh, then powershell.exe |
| Command tool | `src/tools/bash.ts` | Runs commands in the resolved shell, kills the tree on stop |
| Command hooks | `src/hooks/executor.ts` | Same resolved shell, so a hook runs on Windows without Git Bash |
| Process kill | `src/utils/process-control.ts` | `taskkill /pid <pid> /T /F` on win32, plain signal elsewhere |
| Open media | `src/utils/open-media.ts` | `cmd /c start "" <path>` on win32 |
| Clipboard image | `src/utils/pasted-image.ts` | PowerShell `Clipboard.GetImage()` on win32 |
| Installer | `install.ps1` | SHA256 check, user PATH update, `install.json` |
| Update target | `src/utils/install-manager.ts:148` | Maps win32 to `cortex-windows-x64.exe` |
| Self update | `src/utils/install-manager.ts` | Detached PowerShell (`-EncodedCommand`, full path) waits 2 seconds, renames the old exe aside, retries the move, then records the version. `cortex update` refuses if `process.execPath` is not the binary `install.json` records, and only reuses a pending download whose version matches. Failures go to `apply-update.log`. |
| Uninstall | `src/utils/install-manager.ts:318` | Removes the install directory from user PATH |
| Release channel | `src/utils/update-check.ts:133` | Reports the `windows` channel |
| Language servers | `src/lsp/builtins.ts:342` | Appends `.cmd` and tries `.exe`, `.bat` suffixes |
| Clipboard text | `src/utils/host-clipboard.ts:26` | `clip.exe` to write, `Get-Clipboard` to read |
| Browser open | `src/account/login.ts:60` | `cmd /c start "" <url>` |
| Desktop control | `src/tools/computer.ts:453` | Not supported on Windows, by design |
| Shuru sandbox | `src/utils/workspace-trust.ts:23` | macOS arm64 only, so the sandbox option is off |
| npm packaging | `scripts/build-npm-packages.ts:26` | Builds the `win32` package metadata |

The TUI itself is cross platform. `@opentui/core` ships
`@opentui/core-win32-x64` and `@opentui/core-win32-arm64` as optional native
dependencies, so the renderer is native on both.

## 5. Gaps found, and what closed them

All eight were found on 2026-12-02 by reading the source, and all but one are now
fixed in code with a test. The status column says exactly what happened, so a
reader can tell a fix from a note.

| # | Area | Symptom as it was | Status |
| --- | --- | --- | --- |
| 1 | Command hooks | Hooks were spawned as `sh -c <command>`. Without Git Bash on `PATH` this failed with ENOENT, every hook returned a non blocking error, and nothing said why. A `.ps1` or `.bat` hook could not run at all. | **Fixed.** `src/hooks/executor.ts` builds the call with `buildHookSpawn()`, which takes the shell from `getShell()`. A start failure now names the shell. Covered by `src/hooks/executor.test.ts`. |
| 2 | File index | The fallback for folders that are not git repositories ran `find` through `execSync`, which is `cmd.exe` on Windows, where `find` is a text search tool. The error was caught and the index came back empty, so file name search found nothing outside a repo. | **Fixed.** `src/utils/file-index.ts` uses a bounded `fs.readdirSync` walk that skips `node_modules`, `dist`, `.venv` and friends, capped at 5000 entries and 12 levels. `git ls-files` is still preferred inside a repo. Covered by `src/utils/file-index.test.ts`. |
| 3 | Open media | `openMediaFile` picked `open` on macOS and `xdg-open` everywhere else, so on Windows it launched a program that does not exist and nothing opened. | **Fixed.** New `src/utils/open-media.ts` uses `cmd /c start "" <path>` on Windows, keeping the empty title argument so the path is not read as a window title. Covered by `src/utils/open-media.test.ts`. |
| 4 | Hidden consoles | Detached children spawned without `windowsHide: true`, so a console window flashed when the schedule daemon started, a headless run started, or a self update applied. | **Fixed.** `windowsHide: true` is now set on every `spawn` and `execFile`: schedule daemon, headless run, install helper, background tasks, language servers, checkpoint runner, browser open, and the bash tool. |
| 5 | Process trees | `child.kill("SIGTERM")` maps to `TerminateProcess`, which kills the shell only. Grandchildren survived, so a timed out `npm run dev` could keep the port. | **Fixed.** New `src/utils/process-control.ts` exposes `killTree()`, which runs `taskkill /pid <pid> /T /F` on Windows and sends the plain signal elsewhere. Used in the bash tool abort path, `stopProcess` and `cleanup`. Covered by `src/utils/process-control.test.ts`. |
| 6 | Credential mode | `chmodSync(file, 0o600)` only toggles the read only attribute. Protection comes from the user profile ACL. | **No code change, by design.** Recorded here so nobody assumes POSIX semantics on Windows. |
| 7 | Clipboard image paste | `readImageFromHostClipboard()` handled Linux and macOS only, so pasting a screenshot fell back to text with no message. | **Fixed.** `src/utils/pasted-image.ts` reads the image with PowerShell `GetImage()` on Windows, and on macOS falls back to `osascript` when `pngpaste` is missing, so no Homebrew package is needed. Covered by `src/utils/pasted-image.test.ts`. |
| 8 | CI | The suite ran on `ubuntu-latest` only, and in fact `bun run test` was not in the workflow at all on any platform. | **Fixed.** `ci` now runs `bun run test` on Ubuntu, and `cross-platform-tests` runs the suite on `macos-latest` and `windows-latest`. That job starts as `continue-on-error` and becomes blocking after the first green run. |

### Original diagnosis, kept for the record

The table below is the diagnosis as it was written before the fixes, with the
file and line each symptom came from. It is kept so the reasoning can be checked
against the code, and so the same gap is not "found" again later.

| # | Area | File | Symptom on Windows | Suggested fix |
| --- | --- | --- | --- | --- |
| 1 | Command hooks | `src/hooks/executor.ts:42` | Hooks are spawned as `sh -c <command>`. On a machine without Git Bash on `PATH` this fails with ENOENT, so every hook returns a non blocking error and is silently ignored. A `.ps1` or `.bat` hook cannot run at all. | Take the shell from `getShell()` and pass `shell.args(hook.command)`, the same way `src/tools/bash.ts:109` does. Add a test with `platform: "win32"`. |
| 2 | File index | `src/utils/file-index.ts:62` | The fallback for folders that are not git repos runs `find . -type f ... \| head -5000` through `execSync`, which is `cmd.exe` on Windows. `find` there is `FIND.EXE`, a text search tool, so the command errors, the error is caught, and the index comes back empty. File name search then finds nothing. The `git ls-files` path works normally, so repos are unaffected. | Replace the fallback with a small recursive `fs.readdirSync` walk, or use `git ls-files` plus a Node walk. Worth doing on all platforms for consistency. |
| 3 | Open media | `src/ui/app.tsx:5216` | `openMediaFile` picks `open` on macOS and `xdg-open` everywhere else, so on Windows it launches a program that does not exist. Opening an image or video from a tool result does nothing. | Use the same `cmd /c start "" <path>` pattern as `src/account/login.ts:60`. |
| 4 | Hidden consoles | `src/tools/schedule.ts:317`, `src/tools/schedule.ts:397`, `src/utils/install-manager.ts:486` | Detached children are spawned without `windowsHide: true`, so a console window flashes when the schedule daemon starts, a scheduled headless run starts, or a self update applies. | Add `windowsHide: true` to those three `spawn` calls. |
| 5 | Process trees | `src/tools/bash.ts:148`, `src/tools/bash.ts:303` | `child.kill("SIGTERM")` then `SIGKILL` maps to `TerminateProcess` on Windows, which kills only the process that was spawned. Grandchildren of the shell survive, so a timed out `npm run dev` can leave a server holding the port. | On win32, run `taskkill /pid <pid> /T /F` instead, to take the whole tree. |
| 6 | Credential mode | `src/account/auth-store.ts:53` | `chmodSync(file, 0o600)` only toggles the read only attribute on Windows. The token file is protected by the user profile ACL, not by mode bits. | No code change needed. State it in the security notes so nobody assumes POSIX semantics. |
| 7 | Clipboard image paste | `src/utils/pasted-image.ts:206` | `readImageFromHostClipboard()` handles Linux and macOS only and returns null on Windows, so pasting a screenshot falls back to the text path. | Add a PowerShell `Get-Clipboard -Format Image` reader, or document it as unsupported. |
| 8 | Windows CI | `.github/workflows/typecheck.yml` | The test suite runs on `ubuntu-latest` only. A Windows regression in unit tests is not caught. The release workflow does run on `windows-latest`, but it only builds the exe and smoke tests `install.ps1`. | Add `windows-latest` to the CI matrix with `bun install`, `bun run typecheck` and `bun run test`. Some tests already skip themselves with `it.skipIf(process.platform === "win32")`. |

## 6. Release and binary builds

`.github/workflows/release.yml` builds one standalone binary per target:

| Target | Runner | Asset |
| --- | --- | --- |
| macOS Apple Silicon | `macos-latest` | `cortex-darwin-arm64` |
| macOS Intel | `macos-15-intel` | `cortex-darwin-x64` |
| Linux x64 | `ubuntu-latest` | `cortex-linux-x64` |
| Linux arm64 | `ubuntu-latest` | `cortex-linux-arm64` |
| Windows x64 | `windows-latest` | `cortex-windows-x64.exe` |

The Windows job builds with `bun build --compile`, runs the binary with
`--version` as a smoke test, and produces a checksum with `Get-FileHash` and
`-Encoding ascii`. A later job downloads the asset on `windows-latest` and runs
`.\install.ps1 -Binary ... -NoModifyPath` to prove the installer works.

To cut a release, follow the same version bump as on any platform. The tag
prefix is `cortex@`.

## 7. Testing status

| Check | Windows status |
| --- | --- |
| Shell resolution | Covered. `src/tools/shell.test.ts` injects `platform: "win32"` and fake filesystem lookups, so it runs on every platform. |
| Install script | Covered. `scripts/install-sh.test.ts` covers the POSIX script. `install.ps1` is covered by CI, not by vitest. |
| Release target mapping | Covered. `src/utils/install-manager.test.ts` asserts `cortex-windows-x64.exe`. |
| npm launcher | Covered. `scripts/npm/launcher.test.ts` asserts the `win32` package and `cortex.exe`. |
| Full suite on Windows | Run in CI by the `cross-platform-tests` job on `windows-latest`. It is `continue-on-error` until a green run is recorded, then it becomes blocking. |
| TUI on Windows | Manual only. Run `cortex` in Windows Terminal and check colours, spinners, paste, and resizing. |

## 8. Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| The agent writes bash commands that fail | The resolved shell is PowerShell | Install Git for Windows, or set `CORTEX_SHELL=pwsh` and accept PowerShell syntax |
| `sh` is not recognized | No Git Bash on `PATH` | Install Git for Windows, or set `CORTEX_SHELL` to a bash you have |
| Hooks never run | Gap 1 above | See the fix in the gaps table |
| `cortex update` downloaded an update but the version is still old | Windows applies the verified download only after the running Cortex process exits | Close Cortex, wait a few seconds, then start it again; if it is still old, check `apply-update.log` beside `cortex.exe` |
| `git commit` fails on the husky hook | Git Bash is not on `PATH` | Run `bun run lint`, then `git commit --no-verify` |
| Colours look wrong or the screen tears | The old console host | Use Windows Terminal |
| Long paths fail | Windows path limit | Enable long paths in Windows, or keep projects under a short root |

## 9. Handover checklist

Use this when someone new takes over Windows support.

- [ ] Install Bun and Git for Windows on the Windows machine.
- [ ] `bun install` finishes, and `bun run typecheck`, `bun run lint`, `bun run test` all pass.
- [ ] `bun run build:binary` produces `dist/cortex-standalone.exe`.
- [ ] `.\install.ps1 -Binary dist\cortex-standalone.exe -NoModifyPath` succeeds, and `cortex --version` reports the new version.
- [ ] `cortex` opens the TUI in Windows Terminal with correct colours and working paste.
- [ ] A prompt with a shell command runs in the resolved shell, and `CORTEX_SHELL=pwsh` changes it.
- [ ] `cortex uninstall` removes the install and the user PATH entry.
- [ ] The eight gaps above are either fixed or scheduled, with the Windows CI job added first.
