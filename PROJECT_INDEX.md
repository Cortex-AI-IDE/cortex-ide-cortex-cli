# Cortex CLI: Project Index

> Indexed: **2026-12-02** against the live tree. This is the first index written for this repository.
> Workspace: `/mnt/cortex-hdd/cortex_linux/cortex/cortex_cli` (NTFS external HDD, writable)
> Product: **Cortex CLI** (npm/binary name `cortex`) v**1.1.12** (`package.json`), last tag `cortex@1.1.11`
> VCS: git, branch **`main`**, HEAD `fa526dd` *"Server-published update notice; release 1.1.11"* (2026-12-02 14:32 +04), 10 commits, **7 files staged or modified** (the 1.1.12 release: `WINDOWS.md`, `install.sh`, `README.md`, `CHANGELOG.md`, `package.json`, `.gitignore`, `scripts/install-sh.test.ts`)
> Sibling projects: `../cortex-djnago-main/` (the Django server this CLI talks to), `../cortex_desktop_linux/cortex_desktop_linux/` (the desktop IDE it shares account state and project layout with)
> Workspace level index: `../PROJECT_INDEX.md` covers all three halves and the wire contract between them

---

## 1. What This Is

A terminal AI coding agent written in **TypeScript and React for the terminal**, built with **Bun** and **OpenTUI**, shipped as a single compiled binary per OS/CPU. It is a fork of [grok-cli](https://github.com/superagent-ai/grok-cli) (MIT), rewritten around the Cortex product: BYOK providers from the Cortex catalogue, a Cortex account shared with the desktop app, server-published providers, Telegram remote control, and the same `.cortex/` project layout the IDE uses.

| Aspect | Detail |
|---|---|
| Runtime | Bun 1.2+ (`bun build --compile`); the built CLI also runs under Node for `npm install -g` |
| UI | OpenTUI + React 19 (`src/ui/app.tsx`). Headless mode (`-p`) for scripts and CI |
| Providers | 10 registry entries: xai, openai, anthropic, openrouter, google, deepseek, qwen, mimo, `dynamic` (server-published), `custom` (any OpenAI-compatible URL) |
| Model list | Published by the Cortex server (`/api/v1/models/config/`), cached to disk, Desktop's cache and then per-provider built-ins as fallbacks |
| Keys | BYOK, one key per provider, saved in `~/.cortex/cli/user-settings.json`; dynamic providers use `CORTEX_DYN_<SLUG>_KEY`. Keys never leave the machine |
| Account | Optional. `cortex login` writes `~/.cortex/auth.json` — the same file Cortex Desktop uses, so one sign-in covers both and they count as one device |
| Plan | $5/month or $49/year. Gates only the hosted services: Telegram bridge, Telegram voice notes, web search and web fetch |
| Distribution | Five binaries (linux x64/arm64, darwin arm64/x64, windows x64), npm `@cortex-ide/cli`, Homebrew tap, and `curl | bash` installers served by the Django server |
| Tests | **78** vitest files under `src/` + 3 under `scripts/` (vitest, run under Node through a `bun:sqlite` shim); 545 tests, run by CI on Ubuntu and, as an advisory job, on macOS and Windows |
| Licence | MIT |

### Code size (live count, 2026-12-02)

| Metric | Count |
|---|---|
| `.ts`/`.tsx` files under `src/` | **190** |
| Lines under `src/` | **39,952** |
| `src/ui/` (app.tsx, spinners, modals) | 24 files / 9,807 L |
| `src/agent/` (turn loop, compaction, delegations) | 15 files / 5,213 L |
| `src/tools/` (bash, file, grep, glob, web, computer, schedule, todos) | 20 files / 4,222 L |
| `src/utils/` (settings, skills, update-check, install-manager, dirs) | 27 files / 4,225 L |
| `src/llm/` (client, tools, models, batch, media) | 13 files / 3,057 L |
| `src/verify/` (sandbox-aware verification) | 12 files / 2,408 L |
| `src/telegram/` (bridge, pairing, notify, transcription) | 19 files / 1,815 L |
| `src/providers/` (registry, catalog, dynamic, key-providers) | 8 files / 1,727 L |
| `src/lsp/` | 9 files / 1,680 L |
| `src/storage/` (SQLite sessions, transcripts, workspaces) | 13 files / 1,391 L |
| `src/account/` (auth store, login, subscription, voice) | 7 files / 929 L |
| `src/hooks/` | 4 files / 612 L |
| `src/headless/` | 2 files / 509 L |
| `src/memory/` (project memory) | 2 files / 340 L |
| `src/mcp/` | 5 files / 324 L |
| `src/daemon/` (schedule daemon) | 2 files / 264 L |
| Tracked files in git | 224 |

Largest single files: `src/ui/app.tsx` **6,150 L**, `src/agent/agent.ts` **3,031 L**, `src/llm/tools.ts` **1,021 L**, `src/utils/settings.ts` **812 L**, `src/index.ts` **730 L**.

### Release timeline (from `CHANGELOG.md`)

| Version | Date | What shipped |
|---|---|---|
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
    subgraph Entry["Entry: src/index.ts (730 L)"]
        CMD["commander: root flags, telegram-bridge, models, update,<br/>login, logout, account, uninstall, daemon"]
        CFG["resolveConfig(): flags, then env, then settings"]
        HEAD["headless/run.ts: -p prompt, --verify, text/json"]
    end
    subgraph TUI["TUI: src/ui (9.8k L)"]
        APP["app.tsx (6,150 L)<br/>transcript, prompt, slash menu, plan panel,<br/>todos panel, modals (key, provider, model, MCP,<br/>telegram, skills, agents, schedule)"]
        SPIN["spinners.ts / spinner-draw.ts / cortex-spinner.tsx"]
    end
    subgraph Agent["Agent: src/agent (5.2k L)"]
        LOOP["agent.ts (3,031 L)<br/>streamText, tool rounds, approvals,<br/>prompt assembly, hooks"]
        COMP["compaction.ts (485 L)<br/>context-window summarisation"]
        DEL["delegations.ts (364 L)<br/>background sub-agent runs"]
    end
    subgraph LLM["LLM: src/llm (3.1k L)"]
        CLIENT["client.ts: ai-sdk provider wiring"]
        TOOLS["tools.ts (1,021 L): the tool set"]
        MODELS["models.ts: reasoning effort, limits"]
        BATCH["batch.ts: xAI Batch API"]
        MEDIA["media.ts: xAI image and video"]
    end
    subgraph Prov["Providers: src/providers (1.7k L)"]
        REG["registry.ts: 10 provider entries"]
        CAT["catalog.ts: server model catalog + cache"]
        DYN["dynamic.ts: dp/slug/model driver"]
        KEY["key-providers.ts: server BYOK directory"]
    end
    subgraph Acct["Account: src/account (0.9k L)"]
        AUTH["auth-store.ts: ~/.cortex/auth.json, device_id"]
        LOGIN["login.ts: browser + password flow"]
        SUB["subscription.ts: plan gate"]
        VOICE["voice.ts: server transcription"]
    end
    subgraph Store["Storage: src/storage (1.4k L)"]
        DB["db.ts: bun:sqlite at ~/.cortex/cli/cortex.db"]
        SES["sessions.ts, transcript.ts, usage.ts,<br/>workspaces.ts, migrations.ts"]
    end
    subgraph Side["Side systems"]
        TG["telegram/ (1.8k L): bridge, pairing, notify,<br/>turn coordinator"]
        VER["verify/ (2.4k L): recipes, entrypoint,<br/>environment, evidence, orchestrator, retry"]
        LSP["lsp/ (1.7k L): client, runtime, builtins"]
        MCP["mcp/ (0.3k L): catalog, validate, headers"]
        HOOK["hooks/ (0.6k L): pre/post tool, event hooks"]
        SCH["tools/schedule.ts + daemon/scheduler.ts"]
        UTIL["utils/: settings, skills, instructions,<br/>update-check, install-manager, cortex-dirs"]
    end
    subgraph Server["Cortex server (Django, sibling repo)"]
        S1["/api/v1/models/config/"]
        S2["/api/v1/providers/sync/"]
        S3["/api/v1/auth/* and /billing/subscription/"]
        S4["/api/v1/proxy/chat/ (voice)"]
        S5["/api/v1/cli/version/"]
        S6["/install, /install.ps1, /cli/download/*"]
    end

    CMD --> CFG --> APP
    CMD --> HEAD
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

**One loop, three front ends.** `index.ts` resolves configuration once and then picks a front end: the OpenTUI app, the headless runner, the Telegram bridge, or a one-shot subcommand. All of them drive the same `Agent` class, which is the only place a model is called and the only place a tool is executed.

---

## 3. Directory Map (`src/`)

```
src/
├── index.ts                     # 730 L: commander program, config resolution, subcommands
├── bun-sqlite.d.ts              # type shim for bun:sqlite (vitest maps it to node:sqlite)
├── agent/
│   ├── agent.ts                 # 3,031 L: the turn loop (streamText + tools + approvals)
│   ├── compaction.ts            # 485 L: summarise old turns into a checkpoint
│   ├── delegations.ts           # 364 L: background sub-agent tasks and their store
│   ├── tools-impl.ts            # tool implementations shared by sub-agents
│   ├── subagents.ts             # built-in agents: general, explore, vision, verify*, computer
│   └── prompts.ts               # system prompt assembly (env, memory, skills, AGENTS.md)
├── llm/
│   ├── client.ts                # ai-sdk provider creation per ProviderId
│   ├── tools.ts                 # 1,021 L: every tool definition and its execute()
│   ├── models.ts                # model metadata, reasoning effort, context windows
│   ├── batch.ts                 # xAI Batch API client (--batch-api)
│   └── media.ts                 # xAI image and video generation
├── tools/
│   ├── bash.ts + shell.ts       # 657 L: shell execution, background processes, Git Bash/PowerShell
│   ├── file.ts                  # read_file / write_file / edit_file with diff output
│   ├── grep.ts, glob.ts         # ripgrep-backed search, gitignore-aware glob
│   ├── todos.ts                 # todo_write, persisted to .cortex/cli/todos.json
│   ├── ask-user.ts              # 1-4 question panel
│   ├── web.ts                   # search_web chain, web_fetch text extraction
│   ├── schedule.ts              # 610 L: cron-like schedules, run history, daemon control
│   └── computer.ts              # 644 L: macOS desktop control (screenshot, click, type)
├── providers/
│   ├── registry.ts              # provider ids, base URLs, key env vars, API style
│   ├── catalog.ts               # 434 L: fetch/cache/merge the server model catalogue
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
├── ui/                          # app.tsx + modals + spinners + typeahead
├── telegram/                    # bridge, pairing codes, notifications, voice notes, coordinator
├── verify/                      # verification recipes, environment detection, orchestrator
├── lsp/                         # LSP client, built-in servers, runtime query tool
├── mcp/                         # MCP server config, catalog, header parsing, validation
├── hooks/                       # session/tool/compact hooks from settings
├── headless/                    # -p and --verify runners, text/json output
├── daemon/scheduler.ts          # the `cortex daemon` process that fires schedules
└── utils/                       # settings, skills, instructions, dirs, update-check, installer
```

---

## 4. Entry Points and Commands

`src/index.ts` builds one commander program:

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
| `--batch-api` | Use the xAI Batch API |
| `--background-task-file <path>` | Resume a persisted background delegation |
| `cortex telegram-bridge` | Telegram remote control without the TUI |
| `cortex models [--provider]` | List the catalogue |
| `cortex update` | Download the matching binary, verify SHA-256, replace in place |
| `cortex login` / `logout` / `account` | Cortex account (browser flow, or `--password`; `account` prints email, plan, voice languages) |
| `cortex uninstall` | Remove a script install (`--dry-run`, `--keep-config`, `--keep-data`) |
| `cortex daemon [--background]` | Run the schedule daemon |

Main dispatcher order inside the root action: `--update` → `chdir` → `--background-task-file` → `--verify` → `-p` → interactive TUI.

---

## 5. The Agent Loop (`src/agent/agent.ts`)

- Calls the model with `ai`'s `streamText` and `stepCountIs(maxToolRounds)`; streams `text-delta`, `reasoning-delta`, `tool-call`, `tool-result`, `tool-approval-request` and `error` parts to the UI.
- Assembles the system prompt from: environment (OS, shell, cwd), `AGENTS.md` / `CLAUDE.md` project instructions, verified skills catalogue, project memory (`MEMORY.md`) and the tool list for the active provider. Active skills add a second block with their full `SKILL.md` body.
- Hooks fire on session start/end, user prompt submit, pre/post tool, tool failure, stop, tap compaction and sub-agent start/stop.
- Writes every turn to SQLite (`storage/sessions.ts`), and usage to `usage.ts`.
- **Compaction** (`compaction.ts`): when the conversation approaches the model's context window (from the catalogue), older messages are summarised into a checkpoint; the latest checkpoint is mirrored into `MEMORY.md` under "Conversation Summary". `/compact` does it on demand.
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
| `todo_write` | Replaces the task list; also drives the Live Tasks panel |
| `ask_user` | 1–4 questions with headers, options, descriptions, multi-select |
| `search_web` | xAI: xAI's own search. Every other provider: own SerpAPI key → DuckDuckGo HTML → DuckDuckGo instant answers → own Brave key, gated by the plan when no own key exists |
| `web_fetch` | 50,000 character text extraction, 30 s timeout |
| `search_x` | xAI only |
| `generate_image`, `generate_video` | xAI only |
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
| `deepseek` | `DEEPSEEK_API_KEY` | first catalogue model |
| `qwen` | `DASHSCOPE_API_KEY` | first catalogue model |
| `mimo` | `MIMO_API_KEY` | first catalogue model |
| `xai` | `XAI_API_KEY` | `grok-4.3` |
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
| `~/.cortex/cli/user-settings.json` | CLI | Keys, default model per provider, provider, hooks, Telegram config, MCP servers, sub-agents |
| `~/.cortex/cli/cortex.db` | CLI | SQLite: sessions, messages, tool results, usage, recent workspaces (override with `CORTEX_DB_PATH`) |
| `~/.cortex/cli/model_config_cache.json` | CLI | Last catalogue payload |
| `~/.cortex/cli/dynamic_providers_cache.json` | CLI | Last provider sync payload |
| `~/.cortex/cli/skills/<hash>/` | CLI | 248 bundled skills, unpacked once per content hash from the payload embedded in the binary |
| `~/.cortex/cli/skills-state.json` | CLI | Active skill names (`{ version: 1, active: [] }`) |
| `~/.agents/skills/<name>/SKILL.md` | user | User-level skills, override bundled skills of the same name |
| `<project>/.cortex/cli/settings.json` | project | Model, sandbox, provider override |
| `<project>/.cortex/cli/todos.json` | project | Task list |
| `<project>/.cortex/memory/MEMORY.md` | project | Project memory (8 KB cap, injected into every prompt) |
| `<project>/.cortex/shots/`, `.cortex/experiments/` | project | Screenshots and one-off scripts the agent writes |

The first three project directories are created by `utils/cortex-dirs.ts` using exactly the layout Cortex Desktop's `set_project_root()` creates, so a project looks the same in both apps. The CLI keeps everything else under `.cortex/cli/` and `~/.cortex/cli/` so it never collides with the IDE's own `~/.cortex` state.

---

## 10. Telegram Bridge (`src/telegram/`)

- Runs inside the CLI process (or `cortex telegram-bridge`), long-polls `api.telegram.org` with a token kept in local settings. The Cortex server is not in this path except for voice note transcription.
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
| `lsp/` | `client.ts` (342 L), `runtime.ts`, `builtins.ts` (415 L), `types.ts` | Language-server sessions for definition, references, hover, symbols, implementations, call hierarchy |
| `mcp/` | `catalog.ts`, `validate.ts`, `parse-headers.ts`, `client` | MCP servers from settings, namespaced tool ids, header/env parsing |
| `hooks/` | `index.ts`, `types.ts`, `loader.ts` | Shell hooks on session and tool events, as in Claude Code |
| `tools/schedule.ts` + `daemon/scheduler.ts` | 610 + 264 L | Persistent schedules, logs, and the detached daemon that fires them |

---

## 12. UI Layer (`src/ui/`)

`app.tsx` (6,150 L) is the whole TUI: start screen, transcript with tool cards, prompt box, slash menu and typeahead, Live Tasks panel, plan panel, and modals for keys, providers, models, MCP, skills, agents, schedules and Telegram. Supporting files: `spinners.ts` / `spinner-draw.ts` / `components/cortex-spinner.tsx` (the spinner system), `plan.tsx`, `mcp-modal.tsx`, `components/SuggestionOverlay.tsx`, `hooks/useTypeahead.ts`, `text-width-rules.ts` (complex-script padding so Malayalam, Hindi, Tamil, Telugu and similar scripts do not overlap in VTE terminals; `CORTEX_NO_WIDTH_FIX=1` disables).

Slash commands (from the README, all reachable before a key exists): `/key`, `/provider`, `/models`, `/login`, `/account`, `/logout`, `/telegram`, `/help`, `/memory`, `/compact`, `/project`, `/new`, `/clear`, `/sandbox`, `/recaps`, `/mcp`, `/agents`, `/schedule`, `/remote-control`, `/skills`, `/skill`, `/review`, `/verify`, `/commit-push`, `/commit-pr`, `/btw`, `/update`, `/exit`.

---

## 13. Build, Release and Install

| Channel | Path |
|---|---|
| Dev | `bun run dev` (= `bun run src/index.ts`) |
| Compile | `bun run build` (`tsc`) or `bun run build:binary` (single-file binary) |
| Tests | `bun run test` (vitest, `bun:sqlite` shimmed to `node:sqlite`), `bun run typecheck`, `bun run lint` (Biome) |
| Script install | `curl -fsSL https://cortex-ide.app/install \| bash` · `irm https://cortex-ide.app/install.ps1 \| iex` |
| npm / bun | `npm install -g @cortex-ide/cli` (five per-system packages + launcher, built by `scripts/build-npm-packages.ts`) |
| Homebrew | `brew install Cortex-AI-IDE/tap/cortex` (formula built by `scripts/build-homebrew-formula.ts`) |
| Self-update | `cortex update` → counted download → SHA-256 against the release's `checksums.txt` |

Release workflow (`.github/workflows/release.yml`) triggers on tags `cortex@*`, builds on five runners (`ubuntu-latest`, `ubuntu-24.04-arm`, `macos-latest`, `macos-15-intel`, `windows-latest`), smoke-tests each binary, writes checksums, then publishes npm packages, the Homebrew tap and the GitHub release. `typecheck.yml` runs formatting, Biome, typecheck and a binary build; `security.yml` is the dependency/secret scan.

---

## 14. Tests

78 vitest files under `src/` (co-located `*.test.ts`, e.g. `tools/bash.test.ts`, `providers/catalog.test.ts`, `account/account.test.ts`, `verify/orchestrator.test.ts`) plus 3 under `scripts/` (`install-sh.test.ts`, `build-homebrew-formula.test.ts`). 80 files and 545 tests as of 2026-12-02. Rendering is not unit tested; the TUI is exercised by running it.

Platform seams are tested by injecting the platform rather than by running on that platform, so the same file proves both branches anywhere: `tools/shell.test.ts` (shell choice), `hooks/executor.test.ts` (`buildHookSpawn` for PowerShell, Git Bash and POSIX), `utils/open-media.test.ts`, `utils/process-control.test.ts` (`taskkill` plan), `utils/pasted-image.test.ts` (osascript and PowerShell readers) and `tools/computer.test.ts` (desktop helper resolution).

---

## 15. Gotchas

- **Two runtimes.** The shipped binary is Bun; `npm install -g` runs it under Node. `bun:sqlite` is mapped to `node:sqlite` by `src/test/shims` for tests only, so a change that assumes an SQLite API must work on both.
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
- **Stale price copy (found 2026-12-02).** The server repriced Pro to **$5/month or $49/year** on 2026-12-02 (`PLAN_PRICES_USD` in `api/billing_engine.py`), but this repo still says `$10/month or $80/year` in `src/account/subscription.ts` line 30 (`lockedMessage`) and `README.md` line 184. Both are user-visible strings in the locked-tool message, so they are the two places to change when the price moves.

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
| `CHANGELOG.md` | Keep-a-Changelog history, newest first, 1.1.12 at the top |
| `WINDOWS.md` | Windows handover: install paths, dev loop, shell choice, platform branches by file, every gap found with the fix that closed it, the original diagnosis kept for the record, release matrix, testing status |
| `CLAUDE.md`, `AGENTS.md` | Instructions for AI agents working in this repo |
| `docs/plans/` | Design notes: `cortex-port-plan.md`, `cli-version-notice.md`, `cli-download-tracking-plan.md`, `cortex-spinners-v2-plan.md` |
| `LICENSE` | MIT, with the grok-cli attribution |
