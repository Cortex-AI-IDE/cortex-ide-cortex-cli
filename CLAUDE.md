# CLAUDE.md

Cortex CLI (`cortex-cli`): a BYOK terminal AI coding agent with multi-provider support, built on Bun, Vercel AI SDK v6 and OpenTUI/React. See `AGENTS.md` for setup/environment and `README.md` for user docs.

## Commands

| Action | Command |
| --- | --- |
| Run from source | `bun run dev` |
| Typecheck | `bun run typecheck` |
| Tests | `bun run test` (vitest under Node; `bun:sqlite` aliased to `src/test/shims/bun-sqlite.ts`); `bun run test:coverage` adds the coverage floor from `vitest.config.ts` |
| Lint / format | `bun run lint`, `bun run format` (Biome) |
| Build | `bun run build` (tsc → `dist/`), `bun run build:binary` (standalone) |

CI (`.github/workflows/typecheck.yml`) runs format → lint → typecheck → binary build.

## CLI surface (`src/index.ts`)

- `cortex [message]` — interactive TUI; `-p` headless prompt, `--verify`, `--format text|json`, `-s <id|latest>` resume, `-P <provider>`, `-m <model>`, sandbox flags (`--sandbox`, `--allow-net`, `--allow-host`, `--port`), `--batch-api`.
- Subcommands: `telegram-bridge`, `models`, `update`, `uninstall`, `daemon`.

## Source map (`src/`)

- `agent/` — `agent.ts` main loop (largest non-UI file); `compaction.ts` context compaction; `delegations.ts` background subagents; `reasoning.ts` message sanitizing; `vision-input.ts`.
- `providers/registry.ts` — `PROVIDER_REGISTRY` (openrouter default, openai, anthropic, deepseek, qwen, mimo, xai, custom); `DEFAULT_PROVIDER_ID`. Key lookup and provider choice live in `utils/settings.ts` (`getProviderId`, `getApiKey`).
- `providers/catalog.ts` — server model catalog (port of Desktop `remote_models.py`): fetch/cache, `providerForModel`, `getModelGroups`, `modelsForProvider`, `getAnyModelInfo`. `providers/dynamic.ts` — server-defined `dp/<slug>/<model>` providers (port of Desktop `dynamic_providers.py` + `dynamic_provider.py`). Model choice per provider lives in `settings.ts` (`getCurrentModel`, `saveModelSelection`, `modelFitsProvider`).
- `llm/` — model layer: `tools.ts` `createTools()` defines every agent tool; `client.ts` (`LlmProvider`, shared by every provider), `models.ts` (xAI model catalog), `batch.ts` (xAI Batch API), `media.ts` (image/video gen).
- `tools/` — tool implementations: `bash.ts` (incl. Shuru sandbox wrapping, background processes), `computer.ts` (desktop automation), `schedule.ts`, `file.ts`, `grep.ts`, `glob.ts`, `todos.ts`, `ask-user.ts`.
- `ui/` — OpenTUI React UI; `app.tsx` is the main component (very large); modals for agents, MCP, schedules, plans; `slash-menu.ts`, `theme.ts`.
  - Spinners: `ui/spinners.ts` (names, demo colours, compact one-line spinners: a fixed `SPINNER_WIDTH` of Unicode cells per kind, each cell with its own brightness), `ui/spinner-canvas.ts` (anti-aliased alpha rasteriser, HTML-canvas arc rules), `ui/spinner-draw.ts` (large spinners: line-for-line port of desktop `spinner_demo.html` draw functions, half-block pixel output). Components: `CortexSpinner` (one line) and `CortexSpinnerLarge` in `ui/components/cortex-spinner.tsx`. Keep colours/speeds in sync with desktop `spinner_demo.html` / `spinner.py`.
- `storage/` — SQLite via `bun:sqlite`: `db.ts`, `migrations.ts`, `sessions.ts`, `transcript.ts`, `usage.ts`, `workspaces.ts`.
- `mcp/` — MCP server config, validation, runtime tool set, popular catalog.
- `lsp/` — language server client/manager, built-in server definitions, npm cache for LSP installs.
- `hooks/` — user hook config and execution (pre-tool and event hooks).
- `verify/` — project detection recipes and the verify subagent (`entrypoint.ts`, `orchestrator.ts`, `checkpoint.ts`).
- `telegram/` — Telegram bridge (grammy), headless bridge, pairing, streaming previews, audio input.
- `daemon/scheduler.ts` — schedule daemon.
- `memory/project-memory.ts` — per-project memory file.
- `account/` — Cortex account, shared with Desktop (`~/.cortex/auth.json`, `~/.cortex/device_id`): `auth-store.ts`, `client.ts` (Bearer + refresh on 401, `getMe`, `getLicenseKey`), `login.ts` (browser flow on the server-pinned `127.0.0.1:18923/callback`, `--password`, logout; never re-signs-in over a working session, since the same device id would revoke Desktop's), `voice.ts` (`/api/v1/proxy/chat/` `speech_to_text`, used by Telegram voice notes).
- `headless/output.ts` — text/JSON output for `-p` mode.
- `utils/` — `settings.ts` (user/project settings), `skills.ts`, `instructions.ts`, `workspace-trust.ts`, `install-manager.ts`, `at-mentions.ts`, `file-index.ts`, `cortex-dirs.ts`.

## Conventions

- ESM TypeScript; tests sit next to sources as `*.test.ts`.
- Adding an agent tool: implement in `src/tools/`, register in `src/llm/tools.ts`.
- Project-local state lives in `.cortex/`; skills in `.agents/skills/`.

## Release and packaging

- Tag `cortex@X.Y.Z` (a `-` in the version makes it a prerelease and npm `next`) runs `.github/workflows/release.yml`: five native-runner `bun build --compile` binaries, installer smoke tests, a GitHub Release with the binaries, `checksums.txt`, `install.sh`, `install.ps1`.
- npm: `scripts/build-npm-packages.ts` makes `@cortex-ide/cli-<system>` (one binary each, `os`/`cpu` set) plus `@cortex-ide/cli` (launcher `scripts/npm/launcher.cjs`, optionalDependencies, no postinstall). Needs secret `NPM_TOKEN`.
- Homebrew: `scripts/build-homebrew-formula.ts` writes `Formula/cortex.rb` into the tap. Needs secret `HOMEBREW_TAP_TOKEN` and variable `HOMEBREW_TAP_REPO`.
- `https://cortex-ide.app/install` and `/install.ps1` are redirects in the Django server (`cortex/cli_install.py`, setting `CORTEX_CLI_RELEASES_REPO`).
- Shell selection (sh / Git Bash / PowerShell) lives in `src/tools/shell.ts`.

## Gotchas

- Complex scripts: OpenTUI sizes text by grapheme cluster, most terminals (VTE, xterm) by codepoint, so Indic text drifted. `ui/text-width.ts` probes the terminal at startup (cursor position reports, rules in `utils/text-width-rules.ts`) and pads short clusters with invisible U+1160 *before* the cluster (OpenTUI re-places the cursor after multi-codepoint graphemes). Padding is stripped in `terminal-selection-text.ts`; the prompt's EditBuffer is not padded. Off switch: `CORTEX_NO_WIDTH_FIX=1`.

- Release repo (Cortex-AI-IDE/cortex-ide-cortex-cli) is set in three places: `DEFAULT_RELEASES_REPO` in `src/utils/install-manager.ts`, `DEFAULT_REPO` in `install.sh` and `install.ps1`; env `CORTEX_RELEASES_REPO` overrides all three.
- Branding rule: Cortex names belong to the app only (name, logo, tagline, `CORTEX_PROVIDER`/`CORTEX_MODEL`/`CORTEX_*` app settings). Provider settings carry the provider's name (`XAI_API_KEY`, `OPENAI_BASE_URL`, ...), and `grok-*` appears only as xAI model ids. Logo rows live in `src/ui/intro.ts`.
