# Cortex CLI: Project Index

> Indexed: **2026-12-06** against the live tree. Previous pass 2026-12-02 at v1.1.12.
> Workspace: `/mnt/cortex-hdd/cortex_linux/cortex/cortex_cli` (NTFS external HDD, writable)
> Product: **Cortex CLI** (binary name `cortex`, npm `@cortex-ide/cli`) v**1.1.30** (`package.json`), tag `cortex@1.1.30`
> VCS: git, branch **`main`**, HEAD `cc568f1` *"Release 1.1.27: brand title, session panel, radar spinners, faster startup and streaming"* (2026-12-06), **42 commits**, **1,322 tracked files**. Fifteen releases shipped since the last index (1.1.13 → 1.1.27); the Slack channel is added and uncommitted (12 paths).
> Sibling projects: `../cortex-djnago-main/` (the Django server this CLI talks to), `../cortex_desktop_linux/cortex_desktop_linux/` (the desktop IDE it shares account state and project layout with)
> Workspace level index: `../PROJECT_INDEX.md` covers all three halves and the wire contract between them

---

## 1. What This Is

A terminal AI coding agent written in **TypeScript and React for the terminal**, built with **Bun** and **OpenTUI**, shipped as a single compiled binary per OS/CPU. It is a fork of [grok-cli](https://github.com/superagent-ai/grok-cli) (MIT), rewritten around the Cortex product: BYOK providers from the Cortex catalogue, a Cortex account shared with the desktop app, server-published providers, Telegram remote control, and the same `.cortex/` project layout the IDE uses.

| Aspect | Detail |
|---|---|
| Runtime | **Bun 1.2+ only** (`engines.bun >= 1.2.0`). `src/index.ts` asserts the runtime and exits 1 with install instructions under Node; the built binary is `bun build --compile`. Node is no longer a supported runtime (1.1.19) |
| UI | OpenTUI + React 19 (`src/ui/app.tsx`). Headless mode (`-p`) for scripts and CI |
| Providers | 8 registry entries: openai, anthropic, openrouter, google, deepseek, qwen, mimo, `dynamic` (server-published). The old xAI and custom providers are removed |
| Model list | Published by the Cortex server (`/api/v1/models/config/`), cached to disk, Desktop's cache and then per-provider built-ins as fallbacks |
| Keys | BYOK, one key per provider, saved in `~/.cortex/cli/user-settings.json`; dynamic providers use `CORTEX_DYN_<SLUG>_KEY`. Keys never leave the machine |
| Account | Optional. `cortex login` writes `~/.cortex/auth.json` — the same file Cortex Desktop uses, so one sign-in covers both and they count as one device |
| Plan | $5/month or $49/year. Gates only the hosted services: Telegram and Slack bridges, Telegram voice notes, web search and web fetch |
| Distribution | Five binaries (linux x64/arm64, darwin arm64/x64, windows x64), npm `@cortex-ide/cli`, Homebrew tap, and `curl | bash` installers served by the Django server |
| Tests | **127** vitest files under `src/` + 3 under `scripts/`, **1093** tests. CI runs the suite with v8 coverage on Ubuntu (floor: statements 59 / branches 49 / functions 63 / lines 60) and now blocks on macOS and Windows too |
| Licence | MIT |

### Code size (live count, 2026-12-06)

Counts exclude `*.test.ts(x)` unless stated. `src/index.ts` is now a 21-line runtime check; the CLI itself lives in `src/cli.ts`.

| Metric | Count |
|---|---|
| `.ts`/`.tsx` files under `src/` | **301** (174 non-test) |
| Lines under `src/` | **55,458** |
| `src/ui/` (app.tsx, slash menu, spinners, modals, session panel) | 40 files / 13,043 L |
| `src/utils/` (settings, skills, update-check, install-manager, dirs, platform seams) | 30 files / 5,045 L |
| `src/agent/` (turn loop, compaction, delegations) | 6 files / 4,828 L |
| `src/tools/` (bash, file, grep, glob, web, computer, schedule, todos, tool-output) | 13 files / 3,416 L |
| `src/llm/` (client, tools, models, batch, media) | 7 files / 2,360 L |
| `src/verify/` (sandbox-aware verification) | 7 files / 1,605 L |
| `src/lsp/` | 6 files / 1,342 L |
| `src/slack/` (bridge, Web API, Socket Mode, pairing, formatting, audio) | 12 files / 1,813 L |
| `src/telegram/` (bridge, pairing, notify, transcription) | 12 files / 1,309 L |
| `src/storage/` (SQLite sessions, transcripts, workspaces) | 9 files / 1,158 L |
| `src/providers/` (registry, catalog, dynamic, key-providers) | 4 files / 1,111 L |
| `src/account/` (auth store, login, subscription, voice) | 6 files / 657 L |
| `src/hooks/` | 4 files / 636 L |
| `src/mcp/` (config, catalog, tool deferral) | 6 files / 606 L |
| `src/headless/` | 1 file / 308 L |
| `src/types/` | 1 file / 296 L |
| `src/skills/` (bundled payload + router) | 3 files / 241 L |
| `src/memory/` (project memory) | 1 file / 160 L |
| `src/daemon/` (schedule daemon) | 1 file / 136 L |
| `src/cli.ts` + `src/index.ts` | 768 + 21 L |
| Tracked files in git | **1,322** |

Largest single files: `src/ui/app.tsx` **6,610 L**, `src/agent/agent.ts` **3,445 L**, `src/llm/tools.ts` **1,058 L**, `src/utils/settings.ts` **857 L**, `src/utils/install-manager.ts` **830 L**, `src/cli.ts` **768 L**, `src/ui/theme.ts` **676 L**, `src/tools/computer.ts` **674 L**, `src/agent/compaction.ts` **666 L**, `src/tools/bash.ts` **652 L**.

### Release timeline (from `CHANGELOG.md`)

| Version | Date | What shipped |
|---|---|---|
| 1.1.30 | 2026-12-07 | Transcript diffs use OpenTUI's diff renderer (side by side above 110 columns), shell output that contains a patch is rendered as a diff, terminal control codes are stripped from tool output, tool rail glyphs are coloured by activity, and consecutive tool rows form one block |
| 1.1.29 | 2026-12-06 | MiMo `tp-` token-plan keys use the token-plan host; shared provider keys under 8 characters are ignored; project memory is re-read when Desktop updates `MEMORY.md` |
| 1.1.28 | 2026-12-06 | Shared state with Desktop (`remote.json`, `secrets.json`, `mcp.json`, `skills_state.json`, `preferences.json`), provider-key sharing, first-come bridge locks with Take over, MCP/skills parity, Slack channel and voice clips, and Skills/MCP rows in the Ctrl+B session panel; xAI/custom providers, xAI tools and the Batch API removed |
| 1.1.27 | 2026-12-06 | Terminal title `Cortex CLI — <folder>`; right-hand session panel (context, cost, LSP, cwd, branch, version) toggled with Ctrl+B; `--debug` traces; radar-sweep tool spinners; background catalog refresh at startup; frame-batched streaming and memoised transcript rows |
| 1.1.26 | 2026-12-06 | `cortex update` animates while checking/downloading with size progress; Windows updates report the queued binary and restore the old executable on failure |
| 1.1.25 | 2026-12-05 | Installer fallback survives `curl -f` on HTTP 403 |
| 1.1.24 | 2026-12-05 | `install.sh` / `install.ps1` resolve the release tag from the `releases/latest` redirect so a rate-limited GitHub API cannot break installs |
| 1.1.23 | 2026-12-04 | Windows `cortex update` actually replaces a running exe (rename-aside, staged `install.json.next`, `cortex --version` as the version of record, keep the download on failure, `apply-update.log`) |
| 1.1.22 | 2026-12-04 | Windows clipboard is UTF-8 (PowerShell `Set-Clipboard` through a private temp file; `clip.exe` fallback) and tolerates a busy clipboard |
| 1.1.21 | 2026-12-04 | `cortex update` streams the download with elapsed progress, 60 s stall timeout, GitHub API rate-limit fallback, and cleans up its temp directory |
| 1.1.20 | 2026-12-04 | Child-process trees are stopped on exit (`taskkill /T /F`); cached `loadUserSettings`; async git listing for `@` completion; typeahead and notification pollers stop re-scanning unchanged input |
| 1.1.19 | 2026-12-03 | MCP servers stay connected for the session; tool output capped at 2,000 lines / 50 KB with 7-day spill files; unchanged re-reads return one line; prompt cache stays identical across turns; streaming at 30 fps; grouped `/` menu; todo reminders; retries for transient provider failures; blocking macOS/Windows CI; coverage floor; thin Bun-only entry point |
| 1.1.18 | 2026-12-03 | Release-build hardening: 4-minute dependency-install cutoff with a clean-cache retry, 20-minute job timeout. 1.1.17 never published |
| 1.1.17 | 2026-12-03 | `/theme` (Cortex + the desktop's 16 palettes), Spinner Lab tool spinners, install progress on Windows, installer ending rewritten |
| 1.1.16 | 2026-12-03 | Binary and `checksums.txt` come from one tagged release, so a fresh publish cannot mix versions |
| 1.1.15 | 2026-12-03 | `/update`, `cortex --update` and `cortex update` share one real update path (script, npm, Homebrew, source) |
| 1.1.14 | 2026-12-03 | Context-overflow recovery: full-size tool-result counting, images at ~1,600 tokens, 5% compaction margin, mid-turn compaction, compact-and-retry on a streamed overflow. Shuru sandbox hidden off macOS/Apple Silicon |
| 1.1.13 | 2026-12-03 | `skill` tool; skills catalogue becomes a ranked router (106 KB → 11.7 KB per request); MCP tool deferral with `mcp_tool_search`; `/` tags (`/skill:tdd`, `/mcp:github`); switched-on skills only in the menu; Windows sign-in URL fix |
| 1.1.12 | 2026-12-02 | Installer progress UI (MB, percentage, in-place redraw, `NO_COLOR`), `WINDOWS.md` handover guide, `install.sh` trap and macOS awk fixes |
| 1.1.11 | 2026-12-02 | Server-published update notice (`/api/v1/cli/version/`), counted downloads through `cortex-ide.app/cli/download/` with GitHub fallback |
| 1.1.10 | 2026-12-02 | `/telegram` panel, account sign-in shared with Desktop, server-transcribed voice notes, plan gating, complex-script terminal width fix |
| 1.1.9 | 2026-12-01 | Daily update notice, working `cortex update` |
| 1.1.8 | 2026-12-01 | One-command install on all OSes, five binaries, server-driven provider dialog, Live Tasks panel, `ask_user` panel, Windows shell support |
| 1.1.7 and earlier | — | The grok-cli fork and the Cortex port (xAI features, tools, sessions, skills, MCP, LSP) |

---

## 2. Architecture

```mermaid
graph TD
    subgraph Entry["Entry: src/index.ts (21 L) -> src/cli.ts (768 L)"]
        BOOT["index.ts: assertBunRuntime(), then dynamic import"]
        CMD["cli.ts: commander root flags, telegram-bridge, models, update,<br/>login, logout, account, uninstall, daemon"]
        CFG["resolveConfig(): flags, then env, then settings"]
        HEAD["headless/run.ts: -p prompt, --verify, text/json"]
    end
    subgraph TUI["TUI: src/ui (13.0k L)"]
        APP["app.tsx (6,610 L)<br/>transcript, prompt, grouped slash menu, plan panel,<br/>todos panel, session panel, modals (key, provider, model,<br/>MCP, telegram, skills, agents, schedule, theme)"]
        MENU["slash-menu.ts: six groups, skill and MCP tags"]
        SPIN["spinners.ts / spinner-draw.ts / spinner-radar.ts"]
    end
    subgraph Agent["Agent: src/agent (4.8k L)"]
        LOOP["agent.ts (3,445 L)<br/>streamText, tool rounds, approvals, retries,<br/>prompt assembly, hooks"]
        COMP["compaction.ts (666 L)<br/>context-window summarisation"]
        DEL["delegations.ts<br/>background sub-agent runs"]
    end
    subgraph LLM["LLM: src/llm (2.4k L)"]
        CLIENT["client.ts: ai-sdk provider wiring, cache breakpoints"]
        TOOLS["tools.ts (1,058 L): the tool set incl. skill()"]
        MODELS["models.ts: reasoning effort, limits"]
    end
    subgraph Prov["Providers: src/providers (1.1k L)"]
        REG["registry.ts: 8 provider entries"]
        CAT["catalog.ts: server model catalog + cache"]
        DYN["dynamic.ts: dp/slug/model driver"]
        KEY["key-providers.ts: server BYOK directory"]
    end
    subgraph Acct["Account: src/account (0.7k L)"]
        AUTH["auth-store.ts: ~/.cortex/auth.json, device_id"]
        LOGIN["login.ts: browser + password flow"]
        SUB["subscription.ts: plan gate"]
        VOICE["voice.ts: server transcription"]
    end
    subgraph Store["Storage: src/storage (1.2k L)"]
        DB["db.ts: bun:sqlite at ~/.cortex/cli/cortex.db"]
        SES["sessions.ts, transcript.ts, usage.ts,<br/>workspaces.ts, migrations.ts"]
    end
    subgraph Side["Side systems"]
        TG["telegram/ (1.3k L): bridge, pairing, notify,<br/>turn coordinator"]
        VER["verify/ (1.6k L): recipes, entrypoint,<br/>environment, evidence, orchestrator, retry"]
        LSP["lsp/ (1.3k L): client, runtime, builtins"]
        MCP["mcp/ (0.6k L): catalog, validate, headers,<br/>tool deferral (mcp_tool_search)"]
        SKILLS["skills/ (0.2k L): bundled payload hash +<br/>ranked skills router"]
        HOOK["hooks/ (0.6k L): pre/post tool, event hooks"]
        SCH["tools/schedule.ts + daemon/scheduler.ts"]
        UTIL["utils/: settings (cached), skills, instructions,<br/>update-check, install-manager, cortex-dirs"]
    end
    subgraph Server["Cortex server (Django, sibling repo)"]
        S1["/api/v1/models/config/"]
        S2["/api/v1/providers/sync/"]
        S3["/api/v1/auth/* and /billing/subscription/"]
        S4["/api/v1/proxy/chat/ (voice)"]
        S5["/api/v1/cli/version/"]
        S6["/install, /install.ps1, /cli/download/*"]
    end

    BOOT --> CMD
    CMD --> CFG --> APP
    CMD --> HEAD
    APP --> MENU
    APP --> SKILLS
    APP --> LOOP
    HEAD --> LOOP
    LOOP --> TOOLS --> CLIENT --> Prov
    LOOP --> COMP
    LOOP --> DEL
    LOOP --> Store
    CAT --> S1
    DYN --> S2
    KEY --> S2
    AUTH --> S3
    SUB --> S3
    VOICE --> S4
    UTIL --> S5
    UTIL --> S6
    APP --> TG
    APP --> Side
```

**One loop, four front ends.** `index.ts` resolves configuration once and then picks a front end: the OpenTUI app, the headless runner, the Telegram bridge, the Slack bridge, or a one-shot subcommand. All of them drive the same `Agent` class, which is the only place a model is called and the only place a tool is executed.

---

## 3. Directory Map (`src/`)

```
src/
├── index.ts                     # 21 L: assertBunRuntime(), then dynamic import of ./cli
├── cli.ts                       # 768 L: commander program, config resolution, subcommands
├── bun-sqlite.d.ts              # type shim for bun:sqlite
├── agent/
│   ├── agent.ts                 # 3,445 L: the turn loop (streamText + tools + approvals + retries)
│   ├── compaction.ts            # 666 L: summarise old turns and trim mid-turn tool results
│   ├── delegations.ts           # background sub-agent tasks and their store
│   ├── tools-impl.ts            # tool implementations shared by sub-agents
│   ├── subagents.ts             # built-in agents: general, explore, vision, verify*, computer
│   └── prompts.ts               # system prompt assembly (env, memory, skills router, AGENTS.md)
├── llm/
│   ├── client.ts                # ai-sdk provider creation per ProviderId, cache breakpoints
│   ├── tools.ts                 # 1,058 L: every tool definition and its execute()
│   ├── models.ts                # model metadata, reasoning effort, context windows
├── tools/
│   ├── bash.ts + shell.ts       # 652 L: shell execution, background processes, Git Bash/PowerShell
│   ├── file.ts                  # read_file / write_file / edit_file with diff output
│   ├── tool-output.ts           # cap 2,000 lines / 50 KB, spill to ~/.cortex/cli/tool-output/
│   ├── grep.ts, glob.ts         # ripgrep-backed search, gitignore-aware glob
│   ├── todos.ts                 # todo_write, persisted to .cortex/cli/todos.json
│   ├── ask-user.ts              # 1-4 question panel
│   ├── web.ts                   # search_web chain, web_fetch text extraction
│   ├── schedule.ts              # cron-like schedules, run history, daemon control
│   └── computer.ts              # 674 L: host desktop control (screenshot, click, type)
├── providers/
│   ├── registry.ts              # provider ids, base URLs, key env vars, API style
│   ├── catalog.ts               # fetch/cache/merge the server model catalogue
│   ├── dynamic.ts               # dp/<slug>/<model>, forbidden body keys and headers
│   └── key-providers.ts         # server BYOK directory shown in the key dialog
├── account/
│   ├── auth-store.ts            # ~/.cortex/auth.json + ~/.cortex/device_id, shared with Desktop
│   ├── client.ts                # one HTTP helper: base URL, bearer, refresh on 401
│   ├── login.ts                 # browser OAuth-style flow, and --password
│   ├── subscription.ts          # 10-minute plan cache, fails closed
│   └── voice.ts                 # transcribeWithCortex(): /api/v1/proxy/chat/
├── storage/                     # bun:sqlite: sessions, transcripts, workspaces, usage, migrations
├── memory/project-memory.ts     # .cortex/memory/MEMORY.md, 8 KB cap, one entry per session
├── skills/
│   ├── bundled-data.ts          # generated: hash ea29aaba38d1, 248 skills, 1,002 files
│   └── router/                  # ranked skill catalogue for the system prompt
├── ui/
│   ├── app.tsx                  # 6,610 L: transcript, prompt, modals, session panel
│   ├── slash-menu.ts            # six groups, skill/MCP tags, search
│   ├── session-info.ts          # Ctrl+B panel: context, cost, LSP, cwd, branch, version
│   └── spinners.ts, spinner-radar.ts, theme.ts, typeahead hooks
├── telegram/                    # bridge, pairing codes, notifications, voice notes, coordinator
├── verify/                      # verification recipes, environment detection, orchestrator
├── lsp/                         # LSP client, built-in servers, runtime query tool
├── mcp/                         # server config, catalog, header parsing, tool deferral
├── hooks/                       # session/tool/compact hooks from settings
├── headless/                    # -p and --verify runners, text/json output
├── daemon/scheduler.ts          # the `cortex daemon` process that fires schedules
├── types/                       # shared types
└── utils/                       # settings (cached), skills, instructions, dirs, update-check, installer
```

---

## 4. Entry Points and Commands

`src/cli.ts` builds one commander program. `src/index.ts` only asserts Bun, then dynamically imports `./cli`:

| Command / flag | What it does |
|---|---|
| `cortex [message...]` | Start the TUI, optionally with an initial message |
| `-P, --provider <id>` | Active provider (ids in §6) |
| `-k, --api-key <key>` | Save a key for the active provider |
| `-m, --model <model>` / `-u, --base-url <url>` | Model and endpoint override |
| `-p, --prompt <prompt>` | Headless single run, then exit |
| `--verify` | Run the built-in verification flow headlessly |
| `--format text\|json` | Headless output format |
| `--sandbox` / `--no-sandbox` / `--allow-net` / `--allow-host` / `--port` | Shell sandbox controls |
| `-s, --session <id>` | Resume a session, or `latest` |
| `--max-tool-rounds <n>` | Tool round cap, default **400** |
| `-d, --directory <dir>` | Working directory (default `process.cwd()`) |
| `--debug` | Write startup and streaming traces to the CLI log |
| `--background-task-file <path>` | Resume a persisted background delegation |
| `cortex telegram-bridge` | Telegram remote control without the TUI |
| `cortex slack-bridge` | Slack remote control without the TUI (bot + app tokens; Socket Mode) |
| `cortex models [--provider]` | List the catalogue |
| `cortex update` | Download the matching binary, verify SHA-256, replace in place |
| `cortex login` / `logout` / `account` | Cortex account (browser flow, or `--password`; `account` prints email, plan, voice languages) |
| `cortex uninstall` | Remove a script install (`--dry-run`, `--keep-config`, `--keep-data`) |
| `cortex daemon [--background]` | Run the schedule daemon |

Main dispatcher order inside the root action: `--update` → `chdir` → `--background-task-file` → `--verify` → `-p` → workspace trust/sandbox resolution → interactive TUI.

`cortex update`, `cortex --update` and `/update` all reach the same updater (1.1.15). The TUI has no separate self-update path.

---

## 5. The Agent Loop (`src/agent/agent.ts`)

- Calls the model with `ai`'s `streamText` and `stepCountIs(maxToolRounds)`; streams `text-delta`, `reasoning-delta`, `tool-call`, `tool-result`, `tool-approval-request` and `error` parts to the UI.
- **Retries (1.1.19):** every request gets two SDK-level retries (408/429/5xx, overloaded, dropped connection). A turn that failed before producing text, a tool call or a finished step is replayed up to twice, honouring `retry-after`; auth, validation and context-window errors surface immediately.
- Assembles the system prompt from: environment (OS, shell, cwd), `AGENTS.md` / `CLAUDE.md` project instructions, the **ranked skills router** (inactive skills only, at most 30 described), project memory (`MEMORY.md`) and the tool list for the active provider. The prompt is deliberately **identical across turns** so DeepSeek/OpenAI/Anthropic can reuse their prefix cache; request-specific ranked skills ride on the latest user message instead. Active skills add a second block with their full `SKILL.md` body.
- Hooks fire on session start/end, user prompt submit, pre/post tool, tool failure, stop, tap compaction and sub-agent start/stop.
- Writes every turn to SQLite (`storage/sessions.ts`), and usage to `usage.ts`.
- **Tool output cap (1.1.19):** every result is cut to 2,000 lines or 50 KB, with the full text saved under `~/.cortex/cli/tool-output/` (kept 7 days) and the path returned. Re-reading an unchanged file returns a one-line note. Old, re-fetchable results are cleared once ~40k tokens of newer output exist and the clear frees at least 20k.
- **Compaction** (`compaction.ts`): when the conversation approaches the model's context window (from the catalogue), older messages are summarised into a checkpoint; the latest checkpoint is mirrored into `MEMORY.md` under "Conversation Summary". Since 1.1.14 it also trims older tool results *between* steps of one turn, and a streamed context-overflow error triggers one compact-and-retry. `/compact` does it on demand.
- **MCP deferral (1.1.13):** when connected servers' tool definitions exceed `max(4000, 10% of context)`, the request carries loaded tools plus `mcp_tool_search`, and the prompt lists every tool name per server. Tools the user names are loaded up front.
- **Delegations** (`delegations.ts`): `task` tool runs a sub-agent in the foreground; `delegate` runs one in the background, resumable through `delegation_read` / `delegation_list`, and persisted so a restart can pick it up.
- **Sub-agents**: built-ins `general`, `explore`, `vision`, `verify`, `verify-detect`, `verify-manifest`, `computer` (macOS only), plus any custom sub-agent defined in user settings.

---

## 6. Tools

Defined in `src/llm/tools.ts`. Provider-dependent entries are added or deleted from the set before the call.

| Tool | Notes |
|---|---|
| `bash` | 30 s default timeout, `background` starts a managed process |
| `process_logs`, `process_stop`, `process_list` | Manage background shell processes |
| `read_file` | Numbered lines, `start_line`/`end_line` for chunked reads |
| `write_file`, `edit_file` | Diff-producing edits |
| `grep` | ripgrep-backed regex content search |
| `glob` | gitignore-aware file matching |
| `skill` | Loads a skill by name; returns its folder and reference paths. Active skills are already inlined, so they are not resent |
| `mcp_tool_search` | Appears only when MCP tool deferral is active; loads a deferred server's tool definitions |
| `todo_write` | Replaces the task list; also drives the Live Tasks panel |
| `ask_user` | 1–4 questions with headers, options, descriptions, multi-select |
| `search_web` | Own SerpAPI key → DuckDuckGo HTML → DuckDuckGo instant answers → own Brave key, gated by the plan when no own key exists |
| `web_fetch` | 50,000 character text extraction, 30 s timeout |
| `lsp` | Only when an LSP server is configured for the project (`isLspToolEnabled`) |
| `telegram_send_file` | Only while a Telegram bridge is attached |
| `task` | Foreground sub-agent delegation |
| `delegate`, `delegation_read`, `delegation_list` | Background delegation |
| `schedule_create`, `schedule_list`, `schedule_remove`, `schedule_read_log`, `schedule_daemon_status/start/stop` | Scheduled runs and the daemon |
| `computer_*` | macOS desktop control: snapshot, screenshot, click, move, type, press, scroll, launch, list windows, focus window, wait, get |
| `generate_plan` | Plan mode output |

---

## 7. Providers

`src/providers/registry.ts` holds 10 entries; aliases `gpt` (openai), `claude` (anthropic), `dashscope`/`alibaba` (qwen) are accepted by `--provider`.

| Provider id | Key env var | Default model |
|---|---|---|
| `openrouter` (default when unset) | `OPENROUTER_API_KEY` | `anthropic/claude-haiku-4.5` |
| `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-5` |
| `openai` | `OPENAI_API_KEY` | `gpt-5.4` |
| `google` | `GEMINI_API_KEY` | `gemini-3.5-flash` |
| `deepseek` | `DEEPSEEK_API_KEY` | `deepseek-chat` |
| `qwen` | `DASHSCOPE_API_KEY` | `qwen-max` |
| `mimo` | `MIMO_API_KEY` | `mimo-v2-flash` |
| `dynamic` | `CORTEX_DYN_<SLUG>_KEY` per provider | `dp/<slug>/<model>` |
| `custom` | `OPENAI_COMPATIBLE_API_KEY` | requires `-m` |

**The catalogue is server data.** `catalog.ts` fetches `/api/v1/models/config/` (public), validates rows one by one, caches to `~/.cortex/cli/model_config_cache.json`, refetches at most every 5 minutes, and falls back to Desktop's cache (`~/.cortex/...`) and then to `llm/models.ts`. Picking a model routes to the provider that serves it and asks for that provider's key first if it has none. Each provider remembers its own last model.

**Dynamic providers** (`dynamic.ts`) are the same data contract as Desktop's: `dp/<slug>/<upstream>`, one generic OpenAI-compatible driver, `extraBody` merged in, forbidden body keys (`model`, `messages`, `stream`, `tools`, `tool_choice`) and forbidden headers (`authorization`, `content-type`, `host`, `cookie`) rejected, keyless servers given a placeholder key. Cache: `~/.cortex/cli/dynamic_providers_cache.json`, refetch floor 2 minutes.

---

## 8. Server Contract (what this repo asks of the Django sibling)

| Endpoint | Auth | Caller | Purpose |
|---|---|---|---|
| `GET /api/v1/models/config/?ide_version=` | none | `providers/catalog.ts` | Model catalogue; ETag/304 |
| `GET /api/v1/providers/sync/?ide_version=` | none for global, bearer for the user's own rows | `providers/dynamic.ts`, `key-providers.ts` | Server-published providers and the BYOK directory |
| `POST /api/v1/auth/login/`, `/login/credentials/`, `/refresh/`, `/logout/` | — / bearer | `account/client.ts` | Sign-in shared with Desktop |
| `GET /api/v1/auth/me/` | bearer | `account/client.ts` | Email, plan, `voice_languages` |
| `GET /api/v1/billing/subscription/` | bearer | `account/subscription.ts` | Plan refresh |
| `POST /api/v1/proxy/chat/` (`service` = transcription) | licence key | `account/voice.ts` | Telegram voice notes → text (10 MB cap) |
| `GET /api/v1/cli/version/?current=&os=&arch=&channel=` | none | `utils/update-check.ts` | Published CLI version, update command per channel, `/cli/` URL |
| `GET /cli/download/<asset>?v=&via=` | none | `utils/install-manager.ts`, `install.sh`, `install.ps1`, Homebrew | Counted redirect to the GitHub asset; falls back to GitHub |
| `GET /install`, `/install.ps1` | none | the install one-liners | Generated installer scripts |

**Optional overrides:** `CORTEX_SERVER_URL` (catalogue, providers, account), `CORTEX_DOWNLOAD_BASE` (`off` = straight to GitHub), `CORTEX_CI=1` (mark a test download), `CORTEX_NO_UPDATE_CHECK=1`.

**What the server never sees:** provider keys, prompts, source code, session data. The only content that leaves the machine is what a hosted service by definition needs: voice audio for transcription, search queries for the plan's search, and Telegram message text for notification formatting.

---

## 9. Local State and Paths

| Path | Owner | Contents |
|---|---|---|
| `~/.cortex/auth.json` | shared with Desktop | Access/refresh tokens, user snapshot |
| `~/.cortex/device_id` | shared with Desktop | One install identity, counted as one of the account's 5 devices |
| `~/.cortex/remote.json` | shared | Telegram/Slack config, pairing, recipients, notifications, voice (see `SHARED_STATE.md`) |
| `~/.cortex/secrets.json` | shared | Remote tokens and provider API keys, mode 0600; keyring first, file fallback |
| `~/.cortex/mcp.json` | shared | Canonical MCP servers (standard `mcpServers`); project files override |
| `~/.cortex/skills_state.json` | shared | Active skill names (Desktop's file) |
| `~/.cortex/preferences.json` | shared | Provider and default model |
| `~/.cortex/locks/<channel>.lock` | shared | Which client owns the Telegram/Slack bridge |
| `~/.cortex/cli/user-settings.json` | CLI | Keys, default model per provider, provider, hooks, Telegram and Slack config (both Slack tokens, approved users, DM channels, audio input), MCP servers, sub-agents |
| `~/.cortex/cli/cortex.db` | CLI | SQLite: sessions, messages, tool results, usage, recent workspaces (override with `CORTEX_DB_PATH`) |
| `~/.cortex/cli/model_config_cache.json` | CLI | Last catalogue payload |
| `~/.cortex/cli/dynamic_providers_cache.json` | CLI | Last provider sync payload |
| `~/.cortex/cli/skills/<hash>/` | CLI | 248 bundled skills / 1,002 files, unpacked once per content hash (`ea29aaba38d1`) from the payload embedded in the binary |
| `~/.cortex/cli/skills-state.json` | CLI | Active skill names (`{ version: 1, active: [] }`), survive restarts and ride in the system prompt |
| `~/.cortex/cli/tool-output/` | CLI | Full text of capped tool results, kept 7 days; the result carries the path |
| `~/.agents/skills/<name>/SKILL.md` | user | User-level skills, override bundled skills of the same name |
| `<project>/.cortex/cli/settings.json` | project | Model, sandbox, provider override |
| `<project>/.cortex/cli/todos.json` | project | Task list |
| `<project>/.cortex/memory/MEMORY.md` | project | Project memory (8 KB cap, injected into every prompt) |
| `<project>/.cortex/shots/`, `.cortex/experiments/` | project | Screenshots and one-off scripts the agent writes |

The first three project directories are created by `utils/cortex-dirs.ts` using exactly the layout Cortex Desktop's `set_project_root()` creates, so a project looks the same in both apps. The CLI keeps everything else under `.cortex/cli/` and `~/.cortex/cli/` so it never collides with the IDE's own `~/.cortex` state.

---

## 10. Telegram Bridge (`src/telegram/`)

- Runs inside the CLI process (or `cortex telegram-bridge`), long-polls `api.telegram.org` with a token kept in local settings. The Cortex server is not in this path except for voice note transcription.
- **Slack is the second channel** (`src/slack/`, 12 modules): `bridge.ts` enforces the DM-only gates, `api.ts` is the form-encoded Web API, `socket-mode.ts` is an outgoing `wss://` Socket Mode client that acknowledges every envelope before handling it, `format.ts` converts agent Markdown to Slack mrkdwn, `pairing.ts` stores approved users plus their DM channel, and `audio-input.ts` detects a clip (Slack records voice as MP4 with `video/mp4`; the waveform, `media_display_type`, an audio filetype or the `audio_message*.mp4` name are the signals), downloads it and transcribes it through the Cortex server (`speech_to_text`), exactly as Telegram voice notes do. `cortex slack-bridge` is the headless twin of the Telegram command; `/slack` and `/remote-control` → Slack drive the TUI panel. No server and no new package.
- Pairing direction matches Desktop: the **computer** shows the code, the phone sends `/pair CODE`. Code lives 1 hour to never, single use or reusable.
- Inbound messages drive the agent through a turn coordinator so a phone message cannot interleave with a terminal turn.
- Run notifications ("run started", "finished with the answer", "failed") with quiet hours.
- Voice notes: audio → `transcribeWithCortex()` → text → agent, whichever provider chats.
- Only one poller may own a bot; the CLI detects and reports the conflict (usually Cortex Desktop polling the same token).

---

## 11. Verification, LSP, MCP, Hooks, Schedules

| System | Files | What it does |
|---|---|---|
| `verify/` | `recipes.ts` (516 L), `entrypoint.ts` (439 L), `environment.ts`, `evidence.ts`, `orchestrator.ts`, `checkpoint.ts`, `retry.ts`, `runtime-prep.ts` | Detects the project type, picks a build/test/smoke recipe, runs it in the sandbox, collects evidence, retries on transient failures. Backs `--verify`, `/verify`, and the `verify*` sub-agents |
| `lsp/` | `client.ts` (346 L), `runtime.ts`, `builtins.ts` (409 L), `manager.ts`, `npm-cache.ts`, `types.ts` | Language-server sessions for definition, references, hover, symbols, implementations, call hierarchy |
| `mcp/` | `catalog.ts`, `runtime.ts`, `pool.ts`, `defer.ts`, `validate.ts`, `parse-headers.ts` | MCP servers from settings, session-persistent pool, namespaced tool ids, header/env parsing, tool deferral |
| `skills/` | `bundled-data.ts`, router | 248 bundled skills packed as a content-addressed payload; ranked catalogue for the prompt |
| `hooks/` | `index.ts`, `types.ts`, `loader.ts` | Shell hooks on session and tool events, as in Claude Code |
| `tools/schedule.ts` + `daemon/scheduler.ts` | 612 + 136 L | Persistent schedules, logs, and the detached daemon that fires them |

---

## 12. UI Layer (`src/ui/`)

`app.tsx` (6,610 L) is the whole TUI: start screen, transcript with tool cards, prompt box, grouped slash menu and typeahead, Live Tasks panel, plan panel, right-hand session panel (Ctrl+B: context usage, session cost, LSP status, active skills, MCP servers used by the chat, cwd, branch, version), and modals for keys, providers, models, MCP, skills, agents, schedules, Telegram, Slack and theme. The Slack panel (`ui/slack-panel.ts`) has bot and app token rows, pairing, prompts, the same notification switches as Telegram, and a test message. Supporting files: `slash-menu.ts` (six groups: Session, Code, Model & settings, Extensions, Account & remote, Cortex), `session-info.ts`, `spinners.ts` / `spinner-draw.ts` / `spinner-radar.ts` (the spinner system), `plan.tsx`, `mcp-modal.tsx`, `components/SuggestionOverlay.tsx`, `hooks/useTypeahead.ts`, `text-width-rules.ts` (complex-script padding so Malayalam, Hindi, Tamil, Telugu and similar scripts do not overlap in VTE terminals; `CORTEX_NO_WIDTH_FIX=1` disables).

Slash commands (source list; all reachable before a key exists): `/new`, `/clear`, `/compact`, `/btw`, `/project` (`/projects`, `/cd`), `/memory` (`/mem`), `/recaps` (`/recap`), `/review`, `/verify`, `/commit-push`, `/commit-pr`, `/key` (`/api-key`, `/apikey`), `/provider` (`/providers`), `/model` (`/models`), `/sandbox`, `/theme` (`/themes`, `/colors`), `/mcp` (`/mcps`), `/agents` (`/agent`), `/schedule` (`/schedules`), `/skills`, `/skill`, `/telegram`, `/slack`, `/remote-control`, `/login` (`/signin`), `/logout` (`/signout`), `/account`, `/update`, `/help`, `/quit` (`/exit`, `/q`).

**The `/` menu is grouped (1.1.19)** and serves commands plus switched-on skills and MCP servers. Selecting a skill or server adds a tag to the prompt (`/skill:tdd`, `/mcp:github`) instead of sending it alone; Enter sends tags and message together, for that message only. A bare `/` shows commands only.

---

## 13. Build, Release and Install

| Channel | Path |
|---|---|
| Dev | `bun run dev` (= `bun run src/index.ts`) |
| Compile | `bun run build` (`tsc`) or `bun run build:binary` (single-file binary) |
| Tests | `bun run test` (vitest, `bun:sqlite` shim), `bun run test:coverage` (v8 with a floor), `bun run typecheck`, `bun run lint` (Biome) |
| Script install | `curl -fsSL https://cortex-ide.app/install \| bash` · `irm https://cortex-ide.app/install.ps1 \| iex` |
| npm / bun | `npm install -g @cortex-ide/cli` (five per-system packages + launcher, built by `scripts/build-npm-packages.ts`) |
| Homebrew | `brew install Cortex-AI-IDE/tap/cortex` (formula built by `scripts/build-homebrew-formula.ts`) |
| Self-update | `cortex update` → counted download → SHA-256 against the release's `checksums.txt` |

Release workflow (`.github/workflows/release.yml`) triggers on tags `cortex@*`, builds on five runners (`ubuntu-latest`, `ubuntu-24.04-arm`, `macos-latest`, `macos-15-intel`, `windows-latest`), smoke-tests each binary, writes checksums, then publishes npm packages, the Homebrew tap and the GitHub release. `typecheck.yml` runs formatting, Biome, typecheck, `test:coverage` and a binary build on Ubuntu, plus a **blocking** macOS/Windows test matrix (it used to be `continue-on-error`); `security.yml` is the dependency/secret scan. A stuck dependency install is cut off after 4 minutes with one clean-cache retry, and every job has a 20-minute ceiling.

---

## 14. Tests

**127** vitest files under `src/` (co-located `*.test.ts`, e.g. `tools/bash.test.ts`, `providers/catalog.test.ts`, `account/account.test.ts`, `verify/orchestrator.test.ts`, `ui/slash-menu.test.ts`, `ui/spinner-radar.test.ts`, `slack/api.test.ts`, `slack/socket-mode.test.ts`) plus 3 under `scripts/` (`install-sh.test.ts`, `build-homebrew-formula.test.ts`). **1079** tests (shared-state, MCP, skills and Slack suites added 50; xAI/custom and the dead Batch suite removed 29). Rendering is not unit tested; the TUI is exercised by running it.

CI is a real gate: Ubuntu runs `test:coverage` with a v8 floor (statements 59 / branches 49 / functions 63 / lines 60), and macOS/Windows run the plain suite as a blocking matrix job. Tests isolate `HOME`/`USERPROFILE` through `src/test/fake-home.ts` and point every worker at a throwaway database, so a run never touches the real `~/.cortex` or `cortex.db`.

Platform seams are tested by injecting the platform rather than by running on that platform, so the same file proves both branches anywhere: `tools/shell.test.ts` (shell choice), `hooks/executor.test.ts` (`buildHookSpawn` for PowerShell, Git Bash and POSIX), `utils/open-media.test.ts`, `utils/process-control.test.ts` (`taskkill` plan), `utils/pasted-image.test.ts` (osascript and PowerShell readers) and `tools/computer.test.ts` (desktop helper resolution).

---

## 15. Gotchas

- **Bun only, and the entry point must stay thin.** `engines.bun >= 1.2.0`. `src/index.ts` may not statically import anything that reaches `bun:sqlite`; it asserts the runtime first and only then dynamically imports `./cli` (1.1.19). Under Node the CLI prints install instructions and exits 1 instead of dying with `ERR_IMPORT_ATTRIBUTE_MISSING`. Tests still shim `bun:sqlite`; that shim is not a supported runtime path.
- **The system prompt must stay byte-identical across turns.** Ranked skills, project memory and newly loaded MCP tools ride on the latest user message or are appended, never interpolated into the system block. Breaking this silently loses the provider prefix cache and multiplies request size (the 1.1.19 measurement was 552 KB → 93 KB by turn four).
- **Tool output is capped on purpose.** Results are truncated to 2,000 lines / 50 KB with the full text under `~/.cortex/cli/tool-output/` for 7 days. Do not "fix" a truncated result by returning the whole file; page it with `start_line` or point at the spill path.
- **Two server URLs.** `providers/catalog.ts`, `utils/update-check.ts` and `account/*` each default to `https://cortex-ide.app`; `CORTEX_SERVER_URL` overrides them, but the constant is duplicated in three files — change all three together.
- **Plan gating fails closed.** `subscription.ts` treats a missing session, a revoked one or no plan as locked, and caches the answer for 10 minutes (call `resetSubscriptionCache()` after login/logout).
- **Downloads are counted, never required.** If `cortex-ide.app` is down the install still succeeds from GitHub; keep that fallback when touching `install.sh`, `install.ps1` or `install-manager.ts`.
- **`.cortex/` belongs to the IDE.** The CLI must not write outside `.cortex/cli/`, `.cortex/memory/`, `.cortex/shots/` and `.cortex/experiments/` in a project.
- **Windows shell selection** is Git Bash → PowerShell → `CORTEX_SHELL` (WSL's `System32\bash.exe` deliberately skipped). The system prompt names the shell so the model writes the right syntax.
- **One shell seam, everywhere.** `getShell()` in `tools/shell.ts` is the only place that decides a shell. The bash tool and the command hook runner both take it from there. Spawning `sh`, `bash` or `cmd` directly, or running `find` through `execSync`, is how the Windows gaps in section 5 of `WINDOWS.md` happened; do not reintroduce either.
- **Platform seams are pure functions.** `utils/process-control.ts` (`killTreeCommand`), `utils/open-media.ts` (`mediaOpenerFor`), `utils/workspace-trust.ts` (`isShuruSandboxSupported`) and `tools/shell.ts` (`resolveShell`) all take the platform as a parameter, so a Windows or macOS branch is unit tested on Linux.
- **Every spawn passes `windowsHide`.** A detached child without it opens a console window on Windows. This covers the schedule daemon, headless runs, the update helper, background delegations, language servers, the checkpoint runner and the browser opener.
- **The desktop helper is not always local.** `tools/computer.ts` uses the checked out `agent-desktop` only when `process.execPath` is node or bun; in a compiled build that path cannot run a `.js` file, so it falls back to the `agent-desktop` binary on `PATH`.
- **Model ids are provider-routed.** `-m` without `-P` looks the model up in the catalogue and switches provider; a `dp/` id needs the dynamic provider cached.
- **Upstream is grok-cli.** A rebase from upstream will collide in `index.ts`, `agent/` and `ui/`; the Cortex-specific layer is `account/`, `providers/`, `memory/`, `telegram/` and `utils/cortex-dirs.ts`.
- **Stale price copy (still true on 2026-12-06).** The server repriced Pro to **$5/month or $49/year** on 2026-12-02 (`PLAN_PRICES_USD` in `api/billing_engine.py`), but this repo still says `$10/month or $80/year` in `src/account/subscription.ts` line 30 (`lockedMessage`) and `README.md` line 184. Both are user-visible strings in the locked-tool message, so they are the two places to change when the price moves.

---

## 16. How to Run

```bash
# development
bun install
bun run dev                              # TUI from source
bun run src/index.ts --help

# headless
bun run src/index.ts -P openai -p "summarise this repository" --max-tool-rounds 20

# account
bun run src/index.ts login               # browser
bun run src/index.ts login --password    # SSH
bun run src/index.ts account

# tests and checks
bun run test
bun run typecheck
bun run lint
```

---

## 17. Where to Look for a Given Change

| You want to change | Open this |
|---|---|
| A CLI flag, subcommand or startup order | `src/index.ts` |
| How a tool behaves for the model | `src/llm/tools.ts` + the implementation in `src/tools/` |
| The turn loop, streaming, approvals | `src/agent/agent.ts` |
| The system prompt or sub-agent prompts | `src/agent/prompts.ts`, `src/agent/subagents.ts` |
| A provider's endpoint, key name or API style | `src/providers/registry.ts` |
| The model list or a catalogue row | server admin (`AIModel`), then `src/providers/catalog.ts` if the payload shape changes |
| Server-published providers | `src/providers/dynamic.ts` + server `providers/` app |
| Sign-in, plan gating, voice | `src/account/` |
| Screens, modals, slash menu, spinners | `src/ui/app.tsx` and siblings |
| Session storage, transcript, usage | `src/storage/` |
| Memory and compaction | `src/memory/project-memory.ts`, `src/agent/compaction.ts` |
| Telegram behaviour | `src/telegram/` |
| Install, update, uninstall | `install.sh`, `install.ps1`, `src/utils/install-manager.ts`, `src/utils/update-check.ts` |
| CI, release matrix | `.github/workflows/` |
| The old Windows handover notes | `WINDOWS.md` |

---

## 18. Docs in Tree (local)

| File | Purpose |
|---|---|
| `README.md` | Full user documentation: install, providers, account, slash commands, configuration, tools, skills |
| `CHANGELOG.md` | Keep-a-Changelog history, newest first, 1.1.27 at the top (1.1.25 has a tag but no changelog section) |
| `WINDOWS.md` | Windows handover: install paths, dev loop, shell choice, platform branches by file, every gap found with the fix that closed it, the original diagnosis kept for the record, release matrix, testing status |
| `CLAUDE.md`, `AGENTS.md` | Instructions for AI agents working in this repo |
| `docs/plans/` | Design notes: `cortex-port-plan.md`, `cli-version-notice.md`, `cli-download-tracking-plan.md`, `cortex-spinners-v2-plan.md`; plus `cortex-spinners-demo.gif` in `docs/` |
| `LICENSE` | MIT, with the grok-cli attribution |
