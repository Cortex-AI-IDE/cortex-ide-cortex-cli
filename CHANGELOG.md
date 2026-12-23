# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.39] - 2026-12-23

### Fixed
- Collapsed diffs no longer show "Error parsing diff": hunk headers are rewritten to match the kept lines, each hunk keeps its own header, and a git diff that was cut short (for example by `head`) still renders. A diff covering several files now shows every file instead of only the first, and removed SQL comments (`-- text`) are no longer miscounted as diff headers.

### Changed
- Tests no longer touch the real `~/.cortex`: every test file starts in a throwaway home directory so Telegram and Slack fixtures cannot overwrite real settings. No CLI behaviour changed.

## [1.1.38] - 2026-12-18

### Changed
- MCP servers start only when a turn needs them. Opening the CLI no longer launches every configured server, and a message no longer waits for all of them to connect; the model starts one through `mcp_tool_search` and can call its tools in the same turn through `mcp_call`. A server you name in your message starts for that turn automatically. The system prompt lists the configured servers by name without their schemas, so a request that needs none of them carries none of their cost.
- The eager MCP schema budget is capped at 8,000 tokens. It used to scale with the model window (10% of 1M is 100k), so with a few shared servers nothing was ever deferred and even "hi" carried every schema. One small server still fits; a browser or desktop-control server is deferred.
- Skills reach the model only when you pick one for a message. The skill catalogue and the switched-on skill bodies are no longer pasted into every system prompt (switched-on skills alone were 417k characters per request). `/skills` and the `/` menu add a skill to the message being written; there is no ON/OFF state to keep in sync any more.
- MCP tool cost is estimated from the real JSON schema length when it is available, instead of a flat 150-token guess per tool.

### Fixed
- A side-by-side diff is shown only when both sides have lines. A new file or a pure addition used to leave the left half blank and squeeze the code into the right half; those now use one full-width column.
- A slash command typed or pasted in full (`/compact`, `/skills`, and the rest) now runs the same handler as picking it from the `/` menu. Before, a command typed in full could be sent to the model as plain text.

## [1.1.37] - 2026-12-17

### Security
- MCP servers defined by a project's own files (`.cortex/mcp.json`, `.mcp.json`, `.cursor/mcp.json`) no longer run just because you opened the folder. Each one needs an explicit approval, remembered per workspace and fingerprinted over its command/URL/env, so a changed definition asks again. Interactive sessions list the pending servers and ask once; headless, scheduled, and bridge runs skip unapproved servers and say so on the first turn. Your own `~/.cortex/mcp.json` servers are unaffected.
- A project's `.cortex/cli/settings.json` can now only tighten the sandbox, never loosen it: it cannot turn off a sandbox you chose, enable network access or host-browser commands you did not opt into, add port forwards or secret mappings, or widen your allowed-host list. Guest-contained fields (checkpoint, shell init, resource caps downward) still apply.
- Sandbox hardening in the bash tool: settings values interpolated into the sandbox wrapper are shell-quoted (a repo file could previously inject host commands through `allowedHosts`/`from`/secrets); the host-browser allowlist no longer lets a second command ride along after a newline, `&`, or process substitution, or match a binary that merely starts with a safe name; and the git mutation guard checks every segment of a compound command, so `git status && git push` is blocked.
- `web_fetch` refuses private and reserved addresses (cloud metadata first among them) and re-validates every redirect hop, so a public URL cannot bounce the fetch into internal services. Loopback stays allowed — checking your own dev server is a normal workflow.
- Telegram and Slack pairing locks for 15 minutes after 5 wrong codes, so a code cannot be ground down for its whole lifetime; a successful pairing clears the counter.
- Schedule records are written 0600 (they can contain sensitive instructions).

### Fixed
- Process warnings no longer paint over the input area mid-session: while interactive, Node/Bun warnings are routed to the log, and the renderer's resize-listener cap is lifted so a long transcript of diffs no longer triggers `MaxListenersExceededWarning`.
- Context-overflow recovery can no longer replay a turn after tools already ran. All three recovery sites now require that nothing was shown and no tool ran, so a mid-turn overflow cannot re-issue the same writes and shell commands.
- A turn that fails mid-way keeps its tool history: the next turn knows which edits and commands already happened instead of silently redoing them. Partial tool calls without results are dropped so history never orphans a tool call.
- Timed-out commands kill the whole process tree, not just the shell — a timed-out `sleep` or dev server no longer survives as an orphan — and the result says it timed out. The same tree-kill now backs cancellation, hooks, and LSP shutdown.
- A provider that goes silent during a delegated sub-agent task no longer hangs the whole turn: sub-agent streams get their own stall watchdog (the parent's disarms while a tool is pending).
- The desktop helper (`agent-desktop`) times out after 60 s instead of hanging the tool call.
- Headless JSON mode emits the partial streamed text before the error event; previously a failed step's text was lost.
- `--max-tool-rounds` rejects 0, negatives, fractions, and garbage with a clear error instead of silently falling back to 400.
- `cd dir && rest` works like a shell: the directory changes and the rest runs there. Other `cd` compounds run in the shell instead of failing with a path error.
- The schedule daemon cannot be spawned twice by concurrent starts (exclusive start lock), and a pidfile whose PID was reused by an unrelated process is detected as stale instead of being reported as the daemon — or killed as it.

### Changed
- Structural cleanup, no behavior change: the desktop tool registrations, input helpers, shared pairing mechanics, MCP config parsing, the tool-view chain, and the whole modal cluster moved out of the giant files into dedicated modules (`llm/computer-tools.ts`, `ui/input-helpers.ts`, `utils/channel-pairing.ts`, `utils/mcp-config.ts`, `ui/transcript-views.tsx`, `ui/modals.tsx`). `app.tsx` drops from 7,746 to 6,188 lines.
- Test coverage of the riskiest modules closed (grep tool, account auth store, storage database, agent-loop failure paths) and the coverage ratchet raised from 59/49/63/60 to 68/58/71/70; the suite is now 158 files / 1,334 tests.
- The shared CLI/Desktop state files document their last-writer-wins concurrency contract; the dead `hasAnsi` export was removed.

## [1.1.36] - 2026-12-17

### Fixed
- Scheduled runs, the schedule daemon, and background delegations now start from an installed standalone binary. Every child CLI run forwarded `process.argv[1]`, which in a compiled build is Bun's virtual entry path (`/$bunfs/root/cortex`, `B:/~BUN/root/...` on Windows); commander rejected it as an unknown command, so none of these features ever launched from the binary. A shared `resolveCliArgs` (`src/utils/cli-invocation.ts`) drops the entry prefix for compiled builds and keeps it for script runs (`bun src/index.ts`, `node dist/index.js`), with unit tests for both paths.

## [1.1.35] - 2026-12-17

### Added
- A tool call the model is still writing shows its progress. While the arguments stream in — a whole file for `write_file`, say — the reply area counts up as `Writing write_file call · 3.2 KB` instead of looking frozen. The agent forwards the SDK's tool-input events as new `tool_input` chunks (`src/types/index.ts`), throttled to one update every 250 ms, and the line clears when the real tool call arrives or the turn ends (`src/ui/app.tsx`).
- After 8 seconds of silence with text already on screen, a `Waiting for the model · 14s` line says so, driven by the last chunk the agent heard from.

### Fixed
- A provider that stops sending mid-reply without closing the stream no longer hangs the turn forever. A watchdog (`src/agent/stream-watchdog.ts`) cancels the attempt after 2 minutes of silence — 5 before its first event, since a large context can take a while to start — and silence while a tool runs does not count. With nothing shown yet the turn is retried like a dropped connection; otherwise it ends with a clear message and the partial reply kept. The stall is reported as itself rather than as the SDK's "Failed to process successful response" for the aborted stream, and never prints "[Cancelled]" — that stays reserved for user cancellations. `CORTEX_STREAM_IDLE_TIMEOUT_MS` overrides both limits; `0` turns the watchdog off. Both failure causes were reproduced against a fake model before the fix.

## [1.1.34] - 2026-12-17

### Added
- A new default theme, **Cortex** ("Graphite & Synapse"), built on a perceptual OKLab colour system: every derived tint (diff rows, dim text, chips, rails) mixes in OKLab so it keeps its hue in all themes, and each hue carries a 12-step scale with semantic roles (text, raised surfaces, accent, signal, feedback, syntax). Text measures 14.7:1 against the background, muted 6.2:1, accent 8.6:1, and derived text colours keep a 4.5:1 WCAG floor, so inline code chips and links pass in every theme. The previous default stays available unchanged as **Cortex Classic**; prompt-mode colours (Agent, Plan, Ask) come from the theme, and `/theme` previews cross-fade.
- Motion through the transcript, behind one switch (`CORTEX_NO_ANIMATION=1` or `animations: false` in user settings): new blocks fade in over 200 ms while streaming, busy labels shimmer, a turn rail runs down the agent rows with an accent band conducting while the agent works and a glow once when the turn finishes (played on the last footer only, so reopening a session plays none), selection highlights and `/theme` swatches ease background changes over 90 ms, scrollbars take the theme's thumb and track in all 11 scrollboxes, and modal scrims use the theme background at 80% instead of fixed black, so light themes dim toward white. Spinners still move with motion off, and colour-blended effects additionally need a truecolor terminal, where 256-colour blending snaps and reads as flicker.
- Turn footers show how long a turn took. Messages are stored with a time of their own instead of one stamp for the whole turn: the agent records when the user sent the message and when each stream step finished, and maps SDK messages onto steps. Existing sessions keep their old timestamps and their footers still show the tool count only.
- `bun run check:ui` renders the transcript through OpenTUI under Bun with a temporary HOME and checks heading bars, bold, code chips, table colour, streaming rebuilds, block fade, live and settle rails and eased selection. It is mutation-tested. Measured idle CPU (~2%) and streaming cost (median ~1 ms, p95 <= 3 ms at 120 columns with all motion on) match the previous release.

### Changed
- Markdown is restyled: prose stays in the text colour with weight and slant carrying bold and italic, inline code is a tinted chip on a raised fill, quotes are muted, bullets faint and links use the accent. Headings level 1-2 get an accent bar, fenced code sits on a raised panel with its language at the top right, and table cells use the theme text colour. Cortex Classic keeps its colours.
- The live reply renders in OpenTUI's native streaming mode, so unfinished emphasis and table rows draw as they will end up, replacing the block split that benchmarked the same (~0.8 ms median per update).
- The status line shows a Signal dot while a turn is live, in a fixed-width slot so nothing shifts; below 100 columns the key hints drop first so they no longer run into the model name.
- OpenTUI upgraded to 0.9.18: syntax styles are keyed to the renderer's scene, tables pad horizontally only, and the status row gets a second line so its text no longer draws over its rule.

### Fixed
- Bold had lost its colour since the upgrade: OpenTUI 0.9 names the style `markup.strong`, which the theme did not map.
- A turn that narrates before calling tools no longer ends early. Text written before the first tool call kept closing the turn, so the common "narrate, call tools, answer" pattern never got a footer; an unknown duration (<0.1 s) is left out of the footer instead of showing "0.0s".

## [1.1.33] - 2026-12-15

### Fixed
- Keys saved in Cortex Desktop now reach the CLI on Linux machines without `secret-tool`. The CLI read the system keyring only through that command, which `libsecret-tools` provides and many desktops leave out, so every provider key and Telegram/Slack token Desktop had stored was invisible here. The CLI now falls back to libsecret through the system Python's GObject bindings (the same Secret Service store and `service=cortex` attributes Desktop uses), loading all Cortex keys in one call and caching them for 30 seconds. Keys are written to the keyring first; `secrets.json` holds a value only when no keyring took it.
- Alibaba keys go to the server they belong to. The CLI sent every Alibaba key to the mainland pay-as-you-go host, so a Token Plan key (`sk-sp-`) or an international key always failed with "Incorrect API key".
- An MCP server removed in Desktop no longer comes back. The CLI merged its legacy `user-settings.json` array into the shared list and wrote it back on the next save; that array now only seeds a missing `mcp.json`. On/off comes from the entry's standard `disabled` flag, since the `cortex` metadata block can be stale.
- Toggling a skill no longer switches off skills that belong to other projects or to Desktop. The picker and `/skills <name>` saved the active list narrowed to the skills found in the current folder; one name is now flipped in the whole saved set.
- Telegram and Slack notification and prompt settings match Desktop. Both apps kept the same choices in `remote.json` under different names, so turning run notifications off in Desktop left them on in the CLI. The CLI now reads Desktop's names first (`enabled`, `events`, `summary`, `quiet_hours`, `inbound`) and writes them on every change.
- `edit_file` writes `$$`, `$&` and `$'` in the new text literally. They were treated as `String.replace` patterns, so `echo "pid $$"` was saved as `echo "pid $"`.
- Files with CRLF line endings keep them. A multi-line `edit_file` in such a file always failed with "old_string not found", and `write_file` over an existing CRLF file converted it to LF; both now match the file's line endings and keep a byte-order mark.

### Added
- Alibaba and MiMo keys are routed to their own region automatically. A key works on one server only, and its prefix tells the plan but not the region, so the CLI asks every server the prefix allows (Alibaba: Singapore, Beijing, Virginia, Hong Kong, Token Plan and Coding Plan; MiMo Token Plan: Singapore, China, Europe) with a request that has no messages and is never run or billed, takes the first that accepts the key and cancels the rest. The answer is saved in `~/.cortex/endpoints.json` by key fingerprint, shared with Desktop. The check starts when a key is set and takes about 0.3 s once per key; later turns read the saved answer. `DASHSCOPE_BASE_URL` and `MIMO_BASE_URL` still win.
- A Token Plan server refusing a model now says the plan does not include it and suggests another model or a pay-as-you-go key, instead of showing the raw 400 response.

### Changed
- Pasted API keys are cleaned the way Desktop cleans them: spaces, line breaks and surrounding quotes are removed.
- Alibaba's default server is the international one (`dashscope-intl`), as in Desktop.

## [1.1.32] - 2026-12-09

### Fixed
- Telegram and Slack tokens are no longer written into `~/.cortex/cli/user-settings.json`. `saveUserSettings` copied the token into the shared store and then wrote the original object to the local 0600 file anyway, so every install kept a plaintext second copy of the bot token and both Slack tokens. The token now goes to the OS keyring or `secrets.json` only, and an existing plaintext copy is removed the next time the token is read, whether it was adopted into the store or was already there.
- Compaction now measures the request it is about to send. The estimate left out the tool schemas entirely (sixty of them with three MCP servers connected), used a flat 5% margin that is smaller than that error on a 1M window, and was never corrected against the provider's own count. A conversation that summarized correctly at an estimated 950k tokens reached the provider at 1,091,213 and was rejected. The estimate now counts the tool schemas, scales the margin with the window (80,000 tokens of cushion at 1M), and is calibrated from the `inputTokens` the provider reports, so the trigger compares like with like.
- A failed compaction no longer retries with the identical request. When nothing could be summarized the recovery re-sent the same oversized bytes and the provider's error reached the screen. The transcript is now forced under the trigger after compacting: old tool results are cleared and every tool result, including the newest, is shortened until it fits.

### Added
- `/browser` chooses which Chrome the AI's browser tools drive: `My Chrome (signed in)` starts chrome-devtools-mcp with `--autoConnect`, so its tools work in the window the user is already signed in to, and `Separate test browser` (the default) keeps the empty automated profile. The choice is stored in `~/.cortex/settings.json` as `browser.ai_browser`, the same key Cortex Desktop reads, with the CLI's `preferences.json` as the copy for a machine where Desktop never ran, and switching it reconnects chrome-devtools on the next turn because the browser mode is part of the MCP pool's connection key.
- In `My Chrome` mode a Playwright MCP call is refused with an explanation instead of run. Playwright always launches its own browser, so the agent would silently see the signed-out version of a page the user is looking at signed in.
- The MCP catalog lists `chrome-devtools` and `playwright`, and the picker tells the user when remote debugging is off and points at `chrome://inspect/#remote-debugging`. Chrome, Chromium, the beta and unstable channels, the snap package and the two Flatpak builds are all checked for `DevToolsActivePort`, so a second install or a sandboxed build is detected too.

### Security
- Provider API keys are no longer written into `~/.cortex/cli/user-settings.json`. A key was saved twice, once in the OS store and once in plaintext in that file, so replacing it with `/key` left the old key readable there for good. Keys now go to the keyring, then the 0600 `secrets.json`, and the settings file keeps only the non-secret fields (`baseURL`, `model`). A key an older build left in the settings file is adopted into the store on first read and the plaintext copy deleted. Server-defined providers use `dyn_<slug>` in the shared `providers` map.
- Credentials are redacted by shape, not only by field name. The logger replaced a field called `apiKey` but wrote any secret hiding inside a string value verbatim, and Telegram puts its bot token in the URL path, so a failed `getMe` logged `https://api.telegram.org/bot<id>:<token>/getMe` in full. `src/utils/scrub.ts` now removes Telegram bot tokens, Slack `xox*` and `xapp-` tokens, `sk-` provider keys, GitHub and AWS keys, JWTs, `Bearer` values, credential headers and `?api_key=`-style query parameters, and both the logger and `logger.fatal`'s message and stack go through it.

### Removed
- Windows support is gone from this repository. `install.ps1`, `WINDOWS.md`, the PowerShell and `cmd` launchers, the `taskkill` plan, the Git Bash and WSL shell resolution, the `win32` release targets and the Windows clipboard and image readers have all been deleted. `install.sh` now refuses anything that is not macOS or Linux instead of trying to build a `windows-x64` target, and the release matrix builds four binaries instead of five.
- `USERPROFILE` is no longer set beside `HOME` in the tests. It existed only because `os.homedir()` reads it on Windows, so `src/test/fake-home.ts` now sets `HOME` alone.

### Changed
- The shell tool runs `/bin/sh` unless `CORTEX_SHELL` names another shell, with no platform detection in between. `getShell()` stays the only place that decides, so the bash tool and the command hook runner still agree.
- The platform seams that remain (`process-control`, `open-media`, `pasted-image`, `workspace-trust`, `intent`) keep their injected-platform shape and are unit tested without that machine.

## [1.1.31] - 2026-12-07

### Fixed
- Starting the CLI no longer freezes on a locked or approval-gated OS keyring. Reading, writing and clearing a keyring entry ran `security` (macOS) or `secret-tool` (Linux) with no timeout, so a keychain that never answered blocked the process indefinitely. Every keyring call now has a two second budget and the `secrets.json` fallback takes over, which is what already happened when the tool was missing. `sysctl`, used for the boot id behind remote-lock ownership, is bounded the same way.
- The macOS and Windows cross platform CI jobs now pass. macOS was hanging until GitHub cancelled it six hours later, leaving orphaned `security` processes, and Windows failed on a single assertion that expected POSIX mode `0600` from NTFS, which reports a fixed `0666` for every file. Unit tests also no longer touch the real keychain: `src/test/setup.ts` disables the keyring for the whole suite alongside the throwaway database it already provisions.

## [1.1.30] - 2026-12-07

### Added
- Diffs in the transcript are drawn by OpenTUI's diff renderer instead of hand-built text rows: side by side above 110 columns and unified below, with line numbers, a sign column and syntax highlighting picked from the file path. A patch that exceeds the transcript budget is cut after its first hunk and reports the exact number of hidden lines, so `ctrl+e` still expands the whole thing.
- `src/ui/filetype.ts` maps a path to a language (`tsx`, `python`, `dockerfile`, `make`, …) and returns an empty string rather than guessing, so an unknown file renders as plain text.
- Shell output that carries a patch (`git diff`, `git show`, a test runner printing the fix it suggests) is now split out and handed to the diff renderer, so the patch arrives with a sign column, line numbers and row tint instead of as flat text. A block over 400 lines stays plain.
- Each tool row draws its glyph in a colour taken from the kind of work it did (read, write, run, search, agent, plan), so a long agent turn can be scanned by activity before any label is read.

### Fixed
- Shell output no longer leaks terminal control codes into the transcript. A command that prints colour (`ls --color`, `git --color`, `npm test`) used to leave raw escape sequences in the tool result, and a progress bar written with carriage returns showed every frame at once. Both are normalised before rendering and before any line count, so bash failures, process logs, markdown tool results and LSP results agree with what was on screen, and the collapse threshold is measured on clean text.
- Diff counts with only one side changed no longer print an empty half (`-0` / `+0`); the zero is dropped and the two counts keep their sign colours.

### Changed
- Syntax highlighting styles are built once per theme and shared by markdown fences, diff bodies and code previews. Previously each markdown render allocated a fresh style object, so the same file could highlight differently depending on where it appeared.
- Consecutive tool rows now touch instead of being separated by a blank line, so a run of calls reads as one block while prose and tool results keep the margin that makes them scannable.
- A diff's content area is a step brighter than the gutter holding its sign and line number, so a changed line reads as a solid block rather than a faint wash.

## [1.1.29] - 2026-12-06

### Fixed
- MiMo token-plan keys (`tp-*`) now use `token-plan-sgp.xiaomimimo.com` instead of the pay-as-you-go host; `sk-*` keys keep `api.xiaomimimo.com`. An explicit `MIMO_BASE_URL` still wins.
- Shared provider keys shorter than 8 characters are ignored, so a stale one-character vault entry is not treated as a key.
- Project memory is now re-read when `MEMORY.md` changes on disk. Cortex Desktop writes the same `<project>/.cortex/memory/MEMORY.md` while the CLI is running; the old one-time snapshot hid those notes until the CLI restarted.

## [1.1.28] - 2026-12-06

### Fixed
- Windows self-update now survives the three ways it failed silently. (1) The swap script is launched with `-EncodedCommand` through the full PowerShell path, so a Group Policy ExecutionPolicy can no longer block `-File` and leave the old exe in place while the CLI printed success. (2) If PATH resolves a different `cortex.exe` (an npm shim or an older install) than `install.json` records, the update refuses and names both paths instead of updating a copy you are not running. (3) A leftover download is reused only when its `install.json.next` matches the release being installed; previously a 1.1.27 file was reused for 1.1.28, failed the checksum and aborted every attempt. The move also retries for 10 seconds against a scanner holding the new file, and the log records `apply script started` so a launch failure is visible.

### Added
- Task lists now follow the prompt lifecycle. Unfinished tasks are loaded on startup and after a session switch, a new prompt clears completed items, the panel only appears while something is unfinished, and a completed `Tasks 9/9` line is no longer repeated in the transcript. An interrupted list is sent as a request-only reminder so the model continues the remaining items instead of starting over.
- The right-hand session panel now lists the skills switched on for the chat and the MCP servers actually used by its tool calls. Each section is hidden when the session is using none, so a plain chat stays as short as before.
- Provider API keys are now shared with Cortex Desktop. Both apps read the same OS keyring entry (`cortex` / `<provider>_api_key`), with a 0600 `~/.cortex/secrets.json` `providers` map as the Windows/no-keyring fallback. `qwen` maps to Desktop's `alibaba`; a key saved in either app works in the other.
- One setup shared with Cortex Desktop under `~/.cortex/`: `remote.json` (Telegram/Slack config, pairing, recipients, notifications, voice), `secrets.json` (0600, keyring fallback), `mcp.json` (standard `mcpServers`), `skills_state.json` (active skills) and `preferences.json` (provider/model). Existing CLI settings are migrated once, with a `.bak` copy.
- A first-come ownership lock (`~/.cortex/locks/<channel>.lock`) so Desktop and the CLI never run the same Telegram/Slack bridge twice. The second client shows who holds it, offers Take over, and the previous owner stands down within 15 seconds.
- MCP servers are read from the shared `~/.cortex/mcp.json` plus `<project>/.cortex/mcp.json`, `.mcp.json` and `.cursor/mcp.json`; the CLI array is converted to the standard format and back.
- Skill discovery now matches Desktop (`~/.claude/skills`, every `~/.<tool>/skills`, `~/.cortex/skills`, then project equivalents); active skills live in the shared `~/.cortex/skills_state.json`.

- Slack remote control, the second channel beside Telegram, matching Cortex Desktop 3.0.85. `/slack` (or `/remote-control` → Slack) takes a bot token (`xoxb-`) and an app token (`xapp-`), pairs a DM with `pair CODE`, and runs prompts from Slack here. Terminal runs can be reported back with the same event switches and quiet hours as Telegram. The transport is Slack Socket Mode over an outgoing WebSocket, so there is no public URL, no inbound port and no server; the bot and app tokens live in `~/.cortex/cli/user-settings.json` (or `SLACK_BOT_TOKEN` / `SLACK_APP_TOKEN`).
- `cortex slack-bridge`, the headless equivalent of `cortex telegram-bridge`, with `--log-file` (default `slack-remote-bridge.log`).
- `slack_send_file`, so an agent answering a Slack prompt can deliver a generated file into the DM.
- Slack voice clips are transcribed by the Cortex server and run as prompts, the same path as Telegram voice notes: the clip is downloaded with the bot token, POSTed to `/api/v1/proxy/chat/` (`speech_to_text`), and the transcript enters the ordinary turn. Slack records voice as MP4 with a `video/mp4` mimetype even though there is no video track, so detection accepts the audio mimetype, `media_display_type: audio`, `audio_wave_samples`, audio filetypes and the `audio_message*.mp4` name, and the mimetype is normalized to `audio/mp4` before upload. A clip wins over a caption. `/slack` gains a "Transcribe voice clips" switch; the language follows the account's Voice input page or `slack.audioInput.language`.
- Inbound Slack messages pass the same gates as Desktop's Slack monitor: DM only, no bots, no edits or joins, duplicate suppression, a 120-second staleness window, six messages per minute, 4,000-character prompts, three queued while busy, and an open pairing code that never runs a prompt.

### Removed
- The legacy grok-era **xAI provider** (`xai`, `XAI_API_KEY`, `grok-*` models) and the **custom OpenAI-compatible provider** (`custom`, `OPENAI_COMPATIBLE_*`). Model ids and providers now come from the Cortex server catalogue and the server-published dynamic providers.
- xAI-only surfaces: `search_x`, `generate_image`, `generate_video`, the image/video media client, and the `--batch-api` flag. `search_web` now always uses the desktop chain (own SerpAPI/Brave key, DuckDuckGo, plan gate).
- The local grok model catalogue and its alias folding. `normalizeModelId` keeps server ids as written.

## [1.1.27] - 2026-12-06

### Added
- Terminal title now shows `Cortex CLI — <folder>` when a graphical terminal is attached.
- Right-hand session panel shows context usage, session cost, LSP status, working directory, branch, and version. Toggle it with Ctrl+B.
- `--debug` writes startup and streaming traces to the CLI log for performance diagnosis.

### Changed
- Compact tool spinners now use an original radar sweep with a fading trail, rendered as braille frames.
- Startup refreshes catalog and provider data in the background so the prompt is usable immediately.
- Streaming groups text into frame batches, emits only new text fragments, and skips no-op transcript updates.

### Fixed
- Busy indicator now shows a live elapsed time while the agent is thinking.
- Conversation transcript rows are memoized so finished history is not rebuilt on every stream tick.

## [1.1.26] - 2026-12-06

### Fixed
- `cortex update` now animates while checking and downloading, with download size progress on interactive terminals.
- Windows updates now report that the verified binary is queued until Cortex exits, report updater launch failures, and restore the old executable if replacing it fails.

## [1.1.24] - 2026-12-05

### Fixed
- The installers no longer fail when GitHub's unauthenticated API is rate-limited (HTTP 403). `install.sh` (Linux, macOS) and `install.ps1` (Windows) now resolve the release tag from the `releases/latest` redirect, which has no such limit, the same fallback `cortex update` already uses. Previously `install.sh` aborted with `curl: (22) ... error: 403`, and `install.ps1` dropped to `releases/latest/download`, which can still point at the previous release right after a publish and mix the exe and `checksums.txt` from two versions.

## [1.1.23] - 2026-12-04

### Fixed
- `cortex update` on Windows now actually installs the new binary. The apply script did `Move-Item -Force` straight onto the running `cortex.exe`, and Windows refuses to overwrite the image of a running process, so the move always failed with "Access is denied". `$ErrorActionPreference = 'Stop'` ended the script there, `stdio: "ignore"` hid the error, and the parent had already reported success. It now renames the old exe aside (which Windows does allow), moves the new one in, and deletes the old file afterwards, retrying the rename for up to 10 seconds while the old process lets go.
- `cortex update` no longer claims a version it never installed. `install.json` was written by the parent before the detached script ran, so a failed swap left it saying `1.1.22` while `cortex --version` still said `1.1.21`, and every later update compared against the phantom version and re-downloaded the same release. The new version is now staged as `install.json.next` and only moved into place by the script after the swap succeeds.
- `cortex update` now compares against the version the binary actually reports. `resolveInstalledVersion` runs `cortex --version` and prefers that answer over `install.json`, so a machine already in the broken state recovers instead of looping on the download.
- A failed Windows update no longer throws away a 127 MB download. The temp directory is kept on failure, and the next run reuses the verified file instead of fetching it again.
- Windows update failures are now diagnosable. Every step is appended to `apply-update.log` next to the binary, and the success message points at that log instead of promising a restart that would not help.

## [1.1.22] - 2026-12-04

### Fixed
- Copying on Windows no longer destroys non-ASCII text. The writer was `clip.exe`, which decodes its input in the OEM code page, so `café 中文` landed on the clipboard as `caf├á├áΣ╡í╡ûç`. Windows and WSL now hand the text to PowerShell `Set-Clipboard` through a private UTF-8 temp file, with `clip.exe` kept only as a fallback.
- Pasting on Windows no longer inserts replacement characters. `Get-Clipboard` was read without setting the console output encoding, so the same text came back as `\ufffd\ufffd??`. The read command now forces `[Console]::OutputEncoding` to UTF-8 first.
- Copying no longer fails outright when another application holds the clipboard open. PowerShell gets an 8 second timeout instead of the 2 second one used for native tools, and the temp file is always deleted.

## [1.1.21] - 2026-12-04

### Fixed
- `cortex update` no longer looks frozen while it downloads. The binary was read into memory in full and written only at the end, so a 127 MB download showed nothing but `Checking for a newer Cortex CLI...` for minutes and left the temp directory empty. The download now streams to disk as it arrives and repaints one line with the percentage and megabytes received.
- `cortex update` no longer waits forever on a stalled connection. `downloadText` had no timeout, and the binary download had none either; both now abort, the binary after 60 seconds without a byte.
- Windows updates no longer leak a temp directory holding the full download. Cleanup was skipped on `win32` because the detached PowerShell script was expected to do it and never did; the apply script now removes its own directory after the move, and every failure path cleans up.
- `cortex update` no longer reports `No matching release found for this platform` when GitHub's unauthenticated API limit is exhausted. The release tag is now read from the `releases/latest` redirect, which has no such limit, and the asset URLs are built from it.

## [1.1.20] - 2026-12-04

### Fixed
- Child processes no longer outlive the CLI on Windows. `child.kill()` only ends the shell there, so `node.exe` grandchildren started by bash, hooks, LSP servers and MCP stdio servers survived every session and accumulated in the background. Those children are now registered and their whole tree is stopped on exit, using `taskkill /T /F` on Windows and a plain signal to the child elsewhere. The synchronous tree helpers are now real synchronous implementations so they still work while the process is exiting.
- The skill tests no longer walk out of their temporary directory. `listProjectSkillRoots` walks upward until it finds a `.git`, and with no marker in the temp root it reached the filesystem root and loaded the developer's own `~/.agents/skills` as project scope, overriding the bundled-skill fixtures. Both suites now create a `.git` marker in their temp root, and the skills tests pass an explicit `userSkillsDir`.

### Performance
- `loadUserSettings` is cached by path, modification time and size, and the entry is invalidated when settings are saved. The render path called it on every frame, so the settings file was read from disk continuously during a session.
- The git file listing for `@` completion uses async `execFile` instead of blocking `execSync`, so a slow or large repository no longer stalls the event loop while the prompt is open.
- The typeahead skips its re-scan when the prompt text has not changed, and its poll interval is 150 ms instead of 100 ms. The notification poller uses a cheap directory probe to skip a full read-and-parse pass when there are no delegations.

## [1.1.19] - 2026-12-03

### Performance
- MCP servers stay connected for the session instead of being started before and closed after every message, and they start in parallel as soon as the CLI opens. With one server that takes 1.5 s to start, each message used to wait 1.5 s before the model was called; now the first waits 0.06 s and later ones 0.02 s. A server reconnects when its settings change or a call through it fails, and all are closed on exit.
- Tool output is capped: every tool result is cut to 2,000 lines or 50 KB, with the full text saved under `~/.cortex/cli/tool-output/` (kept 7 days) and its path in the result; `read_file` returns one page and says which `start_line` continues. A 120 KB file read used to add 128 KB to every later request.
- Reading an unchanged file again returns a one-line note instead of the whole file, including after resuming a session.
- Old, re-fetchable tool results (reads, shell, search, web, MCP) are cleared once more than ~40k tokens of newer output exist and clearing frees at least 20k; the newest result always stays.
- The system prompt is identical on every turn, so providers that cache the start of a prompt (DeepSeek, OpenAI, xAI) reuse it: skills ranked for the request and the project memory no longer change it per turn. Ranked skills now ride on the latest user message for that request only. Newly loaded MCP tools are appended, not inserted. Anthropic gets cache breakpoints on the tools, the system prompt and the latest message.
- Measured with a fake model reading the same 120 KB file over four turns: the fourth request went from 552 KB to 93 KB.
- The footer shows how much of the last request was served from the provider's cache (`· 80% cached`) when the provider reports it.
- Streaming redraws at most 30 times a second instead of once per token, past messages no longer re-render while a reply streams, finished paragraphs are parsed once, and the context counter is cached. A 1,500-chunk reply used 4.3 s of CPU plus 2.4 s catching up after it ended; it now uses 2.8 s plus 0.8 s, and a long chat costs the same as a new one.

### Changed
- The "/" menu is grouped into sections with a heading each: Session, Code, Model & settings, Extensions, Account & remote, and Cortex (update, help and exit, now last). Searching still gives one flat list ranked by match. `/help` uses the same sections.
- Task tracking: the agent is told to keep `todo_write` current (one item in progress, updated as steps start and finish), and after every three tool steps without an update it gets a short reminder with the progress, so the task panel no longer sits at "0/7" while the work is done.
- While the agent works, the prompt shows the spinner in front of the mode label instead of replacing it, so the prompt no longer jumps and looks squashed.

### Added
- Transient provider failures no longer throw away a turn. Every request now gets two SDK-level retries (408/429/5xx, overloaded, dropped connections), and a turn that failed before showing any text, calling any tool, or finishing a step is replayed up to twice, using the provider's `retry-after` when it sends one. Auth, validation and context-window errors still surface immediately, and a retry can never duplicate streamed text or a tool side effect.
- `bun run test:coverage`: the suite with v8 coverage and a floor (statements 59 / branches 49 / functions 63 / lines 60). CI runs it in place of the plain test step, so coverage cannot slide backwards unnoticed.

### Changed
- `package.json` declares `engines.bun >= 1.2.0` instead of a `node` engine this CLI has never supported.
- macOS and Windows tests in CI are now a blocking gate. The job had been `continue-on-error` because the first Windows run was red in eleven places; those are fixed, so a Windows-only regression fails the PR instead of going unnoticed. The suite also gets a 15s per-test timeout, because the agent tests that `await import("./agent")` inside the test body spend close to a second on module loading, which the 5s default could not absorb on a loaded machine.

### Fixed
- Attached images on Windows were silently ignored. The prompt scanner only recognized `file://`, `http(s)://` and paths starting with `/`, so `C:\Users\me\shot.png` - and any UNC path - never matched and the message went out as plain text.
- The test suite no longer opens the real `~/.cortex/cli/cortex.db`. Four agent test files used a session store with no `CORTEX_DB_PATH` override, so a run wrote test sessions into real history and two runs at once collided on sqlite locking (`disk I/O error`). A setup file points every worker at a throwaway database.
- `delegations.test.ts` mocked `child_process` per test with `vi.doMock`, and about one run in three the mock did not take effect: the real `spawn` was called, `start()` still looked successful, and the assertion failed with "Number of calls: 0". The mock is hoisted now.
- Two test files derived their temp root from a fixed path and deleted it in `afterEach`, so two suites running at once deleted each other's directories and databases mid-test (`disk I/O error`, `ENOENT: mkdir /tmp/cortex-workspace-tests`). Each test now gets a unique root.
- The Windows test failures behind that gate: `os.homedir()` reads `USERPROFILE` on Windows, so tests that pointed only `HOME` at a temp directory wrote to the runner's real home. Every test that isolates a home directory now sets both names through `src/test/fake-home.ts`, instead of relying on a mock of the `os` module taking effect; glob results were compared against POSIX separators; a `0600` file-mode assertion and a `chmod`-based "unwritable home" are POSIX-only ideas; and a temp directory was deleted before Windows released its handle.
- `node dist/index.js` used to die with `ERR_IMPORT_ATTRIBUTE_MISSING` / `ERR_UNKNOWN_BUILTIN_MODULE` before printing anything useful. The entry point is now a thin runtime check that explains Cortex needs Bun, prints every install path and exits 1; the CLI moved to `src/cli.ts` and is imported only once the check passes. README, `AGENTS.md` and `WINDOWS.md` no longer suggest running the built CLI with Node.

## [1.1.18] - 2026-12-03

Ships everything listed under 1.1.17. That release never published: its macOS Intel build hung in `bun install` and held the release.

### Fixed
- Release builds: a stuck dependency install is cut off after 4 minutes and retried once with a clean package cache, and every release job now stops after 20 minutes instead of GitHub's 6-hour default.

## [1.1.17] - 2026-12-03

### Added
- `/theme` (also `/themes`, `/colors`): pick a colour theme. The list has Cortex's own theme plus the desktop app's 16: Dark+, Light+, One Dark Pro, Dracula, Monokai, GitHub Dark/Light, Night Owl, Tokyo Night, Catppuccin Mocha, Nord, Solarized Light, and an Accessibility group (High Contrast Dark/Light, Distinct Colors Dark/Light). Moving through the list previews each theme live, Enter keeps it (saved as `colorTheme` in user settings), and Esc goes back. Code blocks, diffs, tables, the plan panel and spinners follow the theme.
- The Windows installer shows download progress (`Downloading... 45.2 MB / 126.8 MB (35%)`), redrawn in place.

### Changed
- Tool-line spinners now use the Spinner Lab designs: orbit, pulse ring, neural constellation, radar sweep, equalizer bars, a four-row data stack, a breathing grid for thinking, a pen drawing a line, particle scatter, a download arrow, and workflow diamonds. Each is a short row of cells with its own brightness and a fixed width, so the tool name next to it no longer jitters. The data stack shows all four rows from its first frame.
- Both install scripts end the same way: the installed version, where it went, and three commands (`cortex`, `cortex --help`, `cortex uninstall`), with "Open a new terminal" only when the PATH was just changed.

### Fixed
- `install.sh` showed no percentage on Linux and macOS: cortex-ide.app answers HEAD with 405, so the size is now read from the same file on GitHub.
- `install.sh` under Git Bash on Windows stopped right after copying the binary (`[[ … ]] && chmod` returned false as a function's last command under `set -e`).
- Tool-line spinners blended onto black even in light themes; they now use the theme background.
- `bun run demo:spinners` failed to start (it imported `spinnerCells`, which no longer existed).

## [1.1.16] - 2026-12-03

### Fixed
- `install.ps1` and `install.sh` could stop with "Checksum mismatch" right after a release was published. They took the binary's version from the GitHub API but `checksums.txt` from `releases/latest/download`, which can still serve the previous release for a while, so the two came from different versions. Both files now come from the one tagged release (`releases/download/cortex@<version>/`).

## [1.1.15] - 2026-12-03

### Fixed
- `/update` in the TUI and `cortex --update` now update the CLI. Both still printed an old "self-update is not configured" note from before the release repository existed, while only `cortex update` in the shell worked. All three now share one path: a script install downloads, checks and swaps in the new binary, npm and Homebrew installs get their own update command, and a source checkout gets the install command for its OS.

## [1.1.14] - 2026-12-03

### Fixed
- Context window overflow. Pointing the CLI at a project could fill a 1M-token window inside one turn and leave the session stuck, every message failing with "maximum context length". Four causes, all fixed:
  - The token estimate counted each tool result as its first 2,000 characters and each image as about 2 tokens. Tool results now count at full size and images at about 1,600 tokens. Compaction also keeps a 5% safety margin, since tool definitions are not counted.
  - Compaction ran only at the start of a turn. Between the tool steps of one turn, older tool results are now shortened, oldest first, until the conversation fits again. The model is told the output was cut and can run the tool again.
  - A streamed overflow error was shown but never recovered from, because `result.response` then failed with "No output generated", which the check did not match. The CLI now compacts and retries once.
- Windows and Linux: Shuru sandbox mode is no longer offered in sandbox settings, and a saved "shuru" setting is read as off. Shuru runs only on macOS on Apple Silicon, and it was making every Bash call fail.

## [1.1.13] - 2026-12-03

### Added
- The `skill` tool. The system prompt no longer carries every skill's description and path; when a task matches a listed skill, the model calls `skill` with its name and gets the body, the folder, and the paths of its reference files. A skill the user already switched on is not resent, because its body is already inlined under `Active Skills`.
- MCP deferral. When the connected servers' tool definitions exceed `max(4000, 10% of the context window)` tokens, the request carries only the tools already loaded plus an `mcp_tool_search` tool, and the prompt lists every tool by name per server. Anything the user names in their message is loaded up front, so a named tool never costs a lookup turn.

### Changed
- The skills catalogue is now a router rather than a dump. It lists only inactive skills, describes at most 30 of them ranked against the user's request, and keeps the rest reachable as bare names. Measured on the 248 bundled skills, the block went from 106.3 KB (about 27k tokens) per request to 11.7 KB (about 3k), an 89% reduction, and to 5.2 KB when there is nothing to rank against.
- `/skills` still lists every skill with its scope and path. The router only affects what the model is given automatically.
- Choosing a skill or an MCP server in the "/" menu now adds a tag to the prompt (`/skill:tdd`, `/mcp:github`) instead of sending the skill on its own. Type "/" again to add more tags, then your message; Enter sends them together, for that message only. Tags with no message are not sent. The "/" menu offers only skills switched on in `/skills`: a bare "/" shows just the commands, `/ski…` lists every switched-on skill, and a name search finds switched-on ones. A switched-on skill already goes with every message, so tagging it does not send it twice.

### Fixed
- Windows: if rundll32 cannot open the sign-in page, PowerShell opens it as an encoded command, so the `&`s in the link are never re-parsed. The WSL fallback no longer goes through `cmd /c start`, which cut the link at the first `&` (the same bug that made 1.1.11 open a broken sign-in page on Windows).
- Windows: rows in the "/" menu no longer wrap in a narrow terminal and leave stale rows behind; every row is cut to one line.
- Asking for an MCP server by name ("use the github mcp server") now loads its tools. The matcher expected `mcp__<server>__<tool>`, but the CLI names them `mcp_<server>__<tool>`.
- In the `/skills` picker, pressing Space while searching no longer switches off the active skills the search hides.
- The `/skills` picker opens on the first switched-on skill instead of row 0, so an active skill no longer looks missing.
- The last row of the "/" palette and the model picker is no longer clipped by the border.

## [1.1.12] - 2026-12-02

### Added
- The CLI now ships the same 248 skills as the Cortex desktop app, embedded in the binary and unpacked once to `~/.cortex/cli/skills/<hash>/` on first run. Discovery has three layers, lowest precedence first: bundled, `~/.agents/skills`, and `.agents/skills` upward to the git root. A skill with the same name in a higher layer replaces the lower one.
- Active skills. `/skills <name>` switches a skill on or off and the choice persists in `~/.cortex/cli/skills-state.json`; active skills ride in the system prompt with their full body, so the model follows them without re-reading the file. `/skill <name> [instructions]` injects one immediately, and typing two or more characters after `/` lists matching skills as menu rows. `/skills` now reports per-scope counts and marks the active set.
- CI now runs the test suite. `bun run test` is a step in the `ci` job, before the binary build, and a new `cross-platform-tests` job runs the same suite on `macos-latest` and `windows-latest`. That job is `continue-on-error` until a first green run is recorded, then it becomes a blocking gate.
- Unit tests for the platform seams: shell selection for hooks, the directory walk behind filename search, the per-platform media opener, the Windows kill plan, the clipboard readers, and the desktop helper resolver.
- `WINDOWS.md`: a handover guide for Windows work, covering requirements, the three install paths, the development loop, how the shell is chosen, every platform-specific branch in the code with its file and line, the known gaps, the release matrix, testing status and a troubleshooting table.

### Fixed
- Command hooks used `sh -c`, which does not exist on Windows without Git Bash: the hook failed with ENOENT and the failure was swallowed. Hooks now run through the same shell the bash tool uses, and a hook that cannot start reports which shell was tried.
- Filename search returned nothing in a folder that is not a git repository on Windows, because the fallback ran `find`, which is a text search tool there. It is now a bounded directory walk on every platform.
- Opening an image or video from a tool result did nothing on Windows. The opener is now chosen per platform, with `cmd /c start` on Windows.
- Stopping a background process on Windows killed the shell but left its children running, which kept ports held after a timeout. The whole tree is killed now.
- Detached children opened a console window on Windows: the schedule daemon, scheduled runs, the update helper, background tasks, language servers and the checkpoint runner now spawn with `windowsHide`.
- Pasting a screenshot did nothing on Windows and needed `pngpaste` on macOS. It uses PowerShell on Windows, and on macOS falls back to the built-in `osascript` when `pngpaste` is absent.
- Desktop control tools could not start in an installed build, because the helper was launched as `cortex agent-desktop.js`. The checked out copy is used only when a JavaScript runtime can run it; otherwise the published `agent-desktop` binary is used, and the error names a real install command.
- A hook that exited with code 2 and wrote nothing to stderr produced a block with an empty reason, and a hook that exited before reading stdin could crash the process with an unhandled EPIPE.
- Opening the sign-in URL reported "opening your browser" even when nothing opened. The launcher was started and its exit code never checked, which is what a desktop with no registered browser handler does, and on WSL the command did not exist at all. The link is now put on the clipboard first, each platform's opener is tried in order and its exit code verified, and the message says when nothing opened and the link must be pasted by hand.
- Terminal paste was dropped in the MCP server editor, the sub-agent editor, the API key dialog and the Telegram token dialog, and a single-line paste in the prompt vanished. OpenTUI only inserts pasted text when a field supplies its own paste handler, so every text field now has one.
- The workspace trust prompt was four lines, and on Linux and Windows answering `n` was treated as yes and remembered, so there was no way to decline. It now says what the agent may do, names the platform the sandbox requires, offers quit, and a typo no longer passes in silence.
- The `install.sh` cleanup trap ran on an empty path and could leave the temporary folder behind. The build-number comparison also used a GNU-awk-only flag that silently failed on macOS.

### Changed
- The installer shows its progress like other CLIs do: the version and platform first, then the download size as it arrives in megabytes with a percentage, the installed path, the folder added to `PATH`, and a green success block with the command to run. On a terminal the progress line redraws in place; when the output is piped it prints one finished line and no carriage returns. Colour is dropped when the output is not a terminal or `NO_COLOR` is set. A server that reports no `Content-Length` shows the bytes only, and the install still succeeds.

## [1.1.11] - 2026-12-02

### Added
- Update notice from the Cortex server: once a day `cortex` asks `cortex-ide.app/api/v1/cli/version/` for the published version, so a new release shows up above the prompt (`↑ Cortex CLI 1.1.11 is available · run cortex update`) without shipping a new client. The notice names the command for this install (`cortex update`, npm or Homebrew) and the `https://cortex-ide.app/cli/` page for copy-and-paste, and falls back to GitHub when the server cannot be reached. `CORTEX_NO_UPDATE_CHECK=1` still turns it off.

### Changed
- Downloads are counted by OS and version: `install.sh`, `install.ps1`, `cortex update` and the Homebrew formula fetch the binary through `cortex-ide.app`, which records the version, OS, CPU and channel, then redirects to the same GitHub file (the SHA-256 check against GitHub's `checksums.txt` is unchanged). No IP address, account or device id is stored. `CORTEX_DOWNLOAD_BASE=off` downloads straight from GitHub, and `CORTEX_CI=1` marks a test download so the server does not count it. If `cortex-ide.app` is unreachable, every client falls back to GitHub and the install still succeeds.

## [1.1.10] - 2026-12-02

### Added
- `/telegram` panel, set up like Cortex Desktop: bot status, pairing code (shown on the computer, sent from the phone as `/pair CODE`, valid 1 hour to Never expires, single use or reusable), Allow prompts, run notifications for work started in the terminal (run started / finished with the answer / failed, quiet hours), Test message, Unpair and Remove bot.
- Telegram explains a conflict: when another program (usually Cortex Desktop) polls the same bot, Cortex says so instead of silently missing messages.
- New start screen: the hexagon mark and the letter-spaced wordmark.
- Ctrl+V and terminal paste work in the API key and bot token boxes.
- Cortex account sign-in: `cortex login` (browser, or `--password`), `cortex account`, `cortex logout`, and `/login`, `/account`, `/logout` in the TUI. The session is shared with Cortex Desktop on the same computer.
- Telegram voice notes are transcribed by the Cortex server, as in Desktop: any chat provider, English, Malayalam and the other voice languages chosen on the account (one language is used as is, several mean auto-detect). Needs a signed-in account with an active plan.

### Changed
- Telegram, Telegram voice notes and the built-in web search and web fetch are Cortex plan services, as in Desktop: they need a signed-in account with an active plan. Your own SerpAPI or Brave key still opens web search, xAI's own search runs on your xAI key, and MCP web tools are never locked.
- The pairing direction now matches Desktop (the computer shows the code). `cortex telegram-bridge --pair-code-file` is gone.
- Slash menu: /login, /account, /logout and /telegram sit right after /provider.

### Removed
- The xAI-only speech-to-text inherited from grok-cli (`src/audio/stt`), which only worked when xAI was the chat provider.

### Fixed
- Malayalam, Hindi, Tamil, Bengali, Gujarati, Telugu and other complex scripts no longer break the screen in terminals such as GNOME Terminal, Ptyxis, xterm and Konsole (overlapping words, lost letters, fragments at the right edge). Cortex asks the terminal at startup how it sizes these scripts and pads each cluster with invisible characters so its layout matches; copied text has no padding. `CORTEX_NO_WIDTH_FIX=1` turns it off. How the letters themselves look is up to the terminal: VTE terminals draw Indic scripts crowded even with plain `printf`; WezTerm shapes Malayalam much better.

## [1.1.9] - 2026-12-01

### Added
- Update notice: once a day Cortex checks for a newer release in the background and shows `↑ Cortex CLI <version> is available · run cortex update` above the prompt and on the start screen. npm and Homebrew installs are shown their own update command. Set `CORTEX_NO_UPDATE_CHECK=1` to turn it off.

### Fixed
- `cortex update` works: it downloads the latest release for your system, checks its SHA-256 and replaces the binary. It used to print "Self-update is not configured".

## [1.1.8] - 2026-12-01

### Added
- The API key dialog lists providers the way Cortex Desktop does, from the Cortex server: its BYOK provider directory in server order, then server-published providers such as Radox AI, each with its description, key hint and signup link. Custom OpenAI-compatible endpoints and xAI are no longer in the dialog; they stay configurable through their env vars and `--provider`.
- Live Tasks panel above the prompt for `todo_write` (done, in progress, pending), and Desktop-style `ask_user` questions: 1-4 questions with headers, options with descriptions, multi-select and a typed answer, chosen in a panel. Fixed: the main chat never passed the question handler to the tool, so questions were always skipped.
- One-command install on every OS, like opencode: `curl -fsSL https://cortex-ide.app/install | bash` (macOS, Linux), `irm https://cortex-ide.app/install.ps1 | iex` (Windows), `npm`/`bun install -g @cortex-ide/cli`, and a Homebrew formula. Releases now build five binaries (darwin-arm64, darwin-x64, linux-x64, linux-arm64, windows-x64), smoke-test them and the installers in CI, and publish the npm packages and tap formula when their secrets are set.
- Windows support for the shell tool: commands run in Git Bash when installed (WSL's `System32\bash.exe` is skipped), otherwise PowerShell, or `CORTEX_SHELL`. The system prompt names the platform and shell so the model writes PowerShell when that is what runs.

### Fixed
- Intel Macs downloaded the Apple Silicon binary on install and update; they now get `cortex-darwin-x64`. Linux arm64 is a supported target.
- `cortex uninstall` on Windows also removes the install folder from the user PATH.

### Changed
- Spinners use crisp Unicode shapes at 17 fps instead of the braille dot grid, which looked blurry in many terminal fonts.
- Rebranded from grok-cli to Cortex CLI: `src/grok/` is now `src/llm/`, Grok-named symbols and copy are gone, and release assets, tags and the install script use `cortex` (`cortex-linux-x64`, `cortex@<version>`, `~/.cortex/cli`).
- OpenRouter is the default provider for new installs. xAI stays available as a regular provider; installs that already have an xAI key and no provider set stay on xAI.
- Provider settings are named after the provider, not Cortex: the xAI key is `XAI_API_KEY` (`CORTEX_API_KEY` removed), the custom endpoint uses `OPENAI_COMPATIBLE_API_KEY` / `OPENAI_COMPATIBLE_BASE_URL`, and the shared `CORTEX_BASE_URL` is replaced by per-provider overrides (`OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL`, `XAI_BASE_URL`, ...).
- Spinners are ported from Cortex Desktop: each tool kind gets its own animated spinner and colour (bash dots, read arc, edit orbit, grep bars, glob scatter, web pulse, sub-agent nodes, todo ring, thinking grid, and the rest of desktop's 18), replacing the generic `⬒⬔⬓⬕` spinner. Running tools now show their spinner instead of a static arrow.
- A turn now ends as soon as the reply does: the session recap is written in the background and appears when ready, instead of keeping the prompt spinner running for up to 8 s. Headless runs still wait for the recap before exiting; quitting the TUI waits at most 1.5 s.
- All spinners share one clock, so spinners on screen together stay in step.
- Spinners now use the design demo's per-spinner colours, fade from a bright head to a dim tail. A large true-colour spinner (`CortexSpinnerLarge`, the demo's canvas code drawn with half-block pixels) is available for roomy spots such as overlays; chat status lines stay one line tall.
- The start screen shows the Cortex logo and the tagline "Think Limitless. Build Beyond." instead of the starfield.
- `cortex update` and the installers download from the Cortex-AI-IDE/cortex-ide-cortex-cli releases (`CORTEX_RELEASES_REPO` overrides).
- Ctrl+V pastes from the system clipboard in the prompt and the API key dialog.
- `/project` and `/models` accept a pasted path or search text: bracketed paste and Ctrl+V now land in the picker's query instead of being dropped, and pasted paths are cleaned up (quotes, `file://` URLs, `%20`, shell-escaped spaces).

- Providers and models work like Cortex Desktop: the model list comes from the Cortex server's catalog (cached, offline-safe, falls back to Desktop's cache), `/models` lists every catalog group, picking a model switches to its provider (asking for its key if needed), and each provider remembers its own model.
- New providers: Google Gemini (`GEMINI_API_KEY`) and Cortex server-defined providers (`dp/<slug>/<model>`, keys per provider via `CORTEX_DYN_<SLUG>_KEY`).
- Fixed: a model saved under one provider (e.g. `grok-4.3`) no longer leaks into another; OpenRouter ids like `x-ai/grok-4.7` keep their prefix; switching provider no longer keeps the old provider's base URL.

- Context compaction now works for every model, not only xAI's: the agent takes each model's context window from the Cortex catalog, so long sessions are summarised into a checkpoint instead of failing with "context too long".
- `/compact` summarises older messages on demand.
- Each compaction checkpoint is also written to `.cortex/memory/MEMORY.md` ("Conversation Summary", the section Cortex Desktop uses), so a new session picks up where the last one left off.
- Trimming `MEMORY.md` no longer deletes Cortex Desktop's own sections.

- Web search works with every provider (your SerpAPI key, then DuckDuckGo, then your Brave key, as in Cortex Desktop), and a new `web_fetch` tool reads web pages as plain text.

- The built-in explore, vision and computer sub-agents run on your current model outside xAI (they used to ask every provider for xAI's `grok-4.3` and fail); vision checks the model accepts images first.
- Desktop-control (`computer_*`) tools and the `computer` sub-agent are offered only on macOS, where agent-desktop works.

### Removed
- The unused self-update modal and update checker (`/update` now just says self-update is not configured yet).
- The x402 crypto payments feature inherited from grok-cli: `src/payments`, `src/wallet`, the `wallet_info`, `wallet_history`, `fetch_payment_info` and `paid_request` tools, `cortex wallet`, `/wallet`, and the `@coinbase/agentkit` dependency. Cortex Desktop has no such feature.
- The `grok` alias for `--provider` (use `xai`).

### Added
- Dedicated grep tool powered by npm ripgrep WASM (#263)
- `/btw` command for side questions (#264)

### Changed
- Switched Telegram voice/audio transcription from whisper.cpp to Grok STT (`/v1/stt`); removed `whisper-cli`, `ffmpeg`, and model-download requirements (#266, #265)
- Install script warns when auto-resolving to a pre-release version (#269)
- Release workflow publishes Sigstore build-provenance attestations (#271)

### Fixed
- RC version tags are published as GitHub prereleases (#268)

## [1.1.5-rc5] - 2026-04-15

### Fixed
- Pipe MCP stdio server stderr to prevent logs bleeding into TUI (#259)

## [1.1.5-rc4] - 2026-04-11

### Added
- Per-mode default models via `modeModels` in user settings (#258)

## [1.1.5-rc3] - 2026-04-09

### Added
- LSP support with server catalog and diagnostics (#255)

## [1.1.5-rc2] - 2026-04-07

### Added
- x402 payment protocol support via AgentKit (#252)
- Brin.sh security scanning for x402 payments (#253)

## [1.1.5-rc1] - 2026-04-05

### Added
- Programmable hooks system with 17 lifecycle events (#248)

## [1.1.4] - 2026-04-05

### Added
- Binary release workflow, install script, and self-management CLI commands (#241)
- Auto-open generated images and videos in the default OS viewer (#244)

### Changed
- Verify command (#240)

### Fixed
- Unbound `tmp_dir` variable error in install script (#242) (#243)

## [1.1.3] - 2026-04-01

### Added
- @-mention file autocomplete (#236)

## [1.1.2] - 2026-04-01

### Added
- Switch computer sub-agent to agent-desktop (#233)

### Removed
- Tracked telegram pair code from repo (#234)

## [1.1.1] - 2026-04-01

### Added
- Verify workflow with sandboxed testing and browser smoke checks (#228)
- Batch mode for headless Grok CLI runs (#231)

## [1.1.0] - 2026-03-26

### Added
- CLI update checker (#223)

### Changed
- Replace commit scan with PR security scan (#224)

### Fixed
- Issue with schedule modal (#226)

## [1.0.0-rc7] - 2026-03-26

### Added
- Scheduled headless runs with daemon and agent tools (#214)
- Shuru sandbox mode for agent shell execution (#215)
- Configurable sandbox settings (network, resources, ports, secrets) (#217)

## [1.0.0-rc6] - 2026-03-24

### Added
- Telegram file attachments — `telegram_send_file` tool for uploading media to Telegram chats (#212)
- Telegram voice/audio transcription via local whisper.cpp with auto model download and ffmpeg conversion (#210)
- Built-in Vision sub-agent for image validation through xAI Responses API (#209)
- Grok media tools (#207)
- Changelog (#206)

### Changed
- Updated app UI (#206)
- Clarify terminal support and unofficial status (#204)

### Fixed
- Mirror Telegram tool activity in TUI (#202)

## [1.0.0-rc5] - 2026-03-23

### Fixed
- Only send reasoningEffort for grok-3-mini (#200)

## [1.0.0-rc4] - 2026-03-23

### Added
- Support for multi-agent Grok models (#197)
- Custom sub-agents with /agents TUI and reliable interrupt (#192)
- Loading animation on streaming (#190)

### Changed
- Clarify headless json output format

## [1.0.0-rc3] - 2026-03-22

### Added
- JSON output mode for headless runs (#185)
- Test helper coverage for rewrite utilities (#184)
- Compaction (#183)
- Support for review command (#182)

### Fixed
- Use package.json version instead of hardcoded "1.0.0" (#188)

### Removed
- Grok.md support (#181)

## [1.0.0-rc2] - 2026-03-20

### Fixed
- Lint issues (#180)

### Changed
- Asset link in README.md
- Image source link in README.md (#179)
- Readme and version (#178)

## [1.0.0-rc1] - 2026-03-20

Initial release.