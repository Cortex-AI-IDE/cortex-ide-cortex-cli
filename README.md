# Cortex CLI

Cortex CLI is a terminal based AI coding agent with bring your own key (BYOK) support for many model providers. It runs an interactive terminal UI and a headless mode for scripts and CI.

## Features

- Interactive terminal UI built with Bun and OpenTUI, plus headless mode (`-p`) for scripts and CI.
- Seven model providers behind one flag: OpenRouter, OpenAI, Anthropic, DeepSeek, Alibaba Qwen, Xiaomi MiMo, and the providers the Cortex server publishes.
- Agent tools: bash, read file, write file, edit file, grep, glob, todo list, ask user, task delegation, schedules, LSP, MCP, web search, web fetch, and desktop computer control (macOS).
- Sessions with transcripts and recaps, per-project memory (`.cortex/memory/MEMORY.md`, auto-updated from recaps and injected into every prompt), sub agents, hooks, project instructions (AGENTS.md), workspace trust, and optional Telegram and Slack remote control bridges.
- Agent skills: 248 bundled inside the binary, plus project skills from `.agents/skills/<name>/SKILL.md` and user skills from `~/.agents/skills/<name>/SKILL.md`. Switch one on with `/skills <name>` or inject one now with `/skill <name>`.
- Web search and web fetch for every provider, like Cortex Desktop: `search_web` tries your `SERPAPI_API_KEY`, then DuckDuckGo, then your `BRAVE_API_KEY`; `web_fetch` reads any page as plain text. Both are Cortex plan services (your own SerpAPI or Brave key opens `search_web` without one).
- Cortex account (`cortex login`, shared with Cortex Desktop): with an active plan it unlocks the hosted services, Telegram and Slack remote control, Telegram voice notes (English, Malayalam and the other voice languages) and web search/fetch, with any provider.

## Install

One command, no installer to click:

```bash
# macOS, Linux
curl -fsSL https://cortex-ide.app/install | bash
```

```bash
# macOS, Linux (Bun must be on PATH: https://bun.sh)
npm install -g @cortex-ide/cli
bun install -g @cortex-ide/cli
```

```bash
# Homebrew (macOS, Linux)
brew install Cortex-AI-IDE/tap/cortex
```

Then run `cortex`. Each release ships a standalone binary for macOS (Apple Silicon and Intel) and Linux (x64 and arm64). Every channel installs that same binary; the script installer checks its SHA256 against the release's `checksums.txt`. `cortex uninstall` removes a script install.

Cortex CLI runs on macOS and Linux. This repository has no Windows build, installer or platform code.

Downloads from the install scripts, `cortex update` and Homebrew go through `cortex-ide.app`, which counts them by OS and version — no IP address, account or device id is stored. Set `CORTEX_DOWNLOAD_BASE=off` to have those fetch straight from GitHub instead; `CORTEX_CI=1` marks a test download the server does not count.

Once a day `cortex` asks the Cortex server for the published CLI version and, when there is a newer one, shows `↑ Cortex CLI <version> is available · run cortex update` above the prompt with the command for how you installed it and the `https://cortex-ide.app/cli/` page. `CORTEX_NO_UPDATE_CHECK=1` turns the check off.

The agent runs commands in `/bin/sh`. Set `CORTEX_SHELL` to use your own shell (bash, zsh, fish).

If a model stops sending in the middle of a reply, Cortex shows `Waiting for the model · 14s` and, after 2 minutes of silence (5 before its first word), stops waiting: it retries when nothing has been shown yet, otherwise it keeps the partial reply and says so. Silence while a tool runs does not count. `CORTEX_STREAM_IDLE_TIMEOUT_MS` changes the limit; `0` turns it off. `CORTEX_NO_ANIMATION=1` turns off UI motion.

### From source

Requires [Bun](https://bun.sh) 1.2 or newer.

```bash
git clone <this repository>
cd cortex_cli
bun install
bun run build
```

Run the built CLI with `bun dist/index.js` (`node dist/index.js` prints how to install Bun instead of a module error), or during development:

```bash
bun run src/index.ts --help
```

## Quick start

Set the key for the provider you want, then start the agent in a project directory:

```bash
# OpenRouter (default provider)
export OPENROUTER_API_KEY=sk-or-v1-...
cortex

# OpenAI
export OPENAI_API_KEY=sk-...
cortex -P openai

# Anthropic
export ANTHROPIC_API_KEY=sk-ant-...
cortex -P anthropic

# DeepSeek
export DEEPSEEK_API_KEY=...
cortex -P deepseek

# Alibaba Qwen through DashScope compatible mode
export DASHSCOPE_API_KEY=...
cortex -P qwen

# Xiaomi MiMo
export MIMO_API_KEY=...
cortex -P mimo

# OpenRouter (any OpenRouter model slug works with -m)
export OPENROUTER_API_KEY=sk-or-...
cortex -P openrouter -m qwen/qwen3-coder
```

Headless mode for scripts:

```bash
cortex -P openai -p "summarize this repository" --max-tool-rounds 20
```

### First run

With no key configured, the CLI opens on an intro screen with the Cortex logo rather than a key prompt:

```
Cortex CLI
Think Limitless. Build Beyond.
Setup needed: add an API key to start chatting
/key add key  /provider switch  /models model  /help commands
```

Nothing is requested until you act. Press `enter` in the empty input box, or run `/key`, to open the setup dialog.

The dialog is provider aware. `up` and `down` switch provider, the input placeholder follows the vendor prefix (`sk-...`, `sk-ant-...`, `sk-or-v1-...`), and the key is stored against the selected provider, so changing provider later does not overwrite keys already saved for the others.

### Slash commands

| Command | Aliases | What it does |
|---|---|---|
| `/key` | `/api-key`, `/apikey` | Add or change an API key |
| `/provider` | `/providers` | Switch provider and API key |
| `/models` | `/model`, `/mode` | Select a model |
| `/help` | | Show available commands |
| `/memory` | `/mem` | Show project memory (`MEMORY.md`) |
| `/compact` | | Summarize older messages into a checkpoint to free up context |
| `/project` | `/projects`, `/cd` | Switch project: pick a recent folder, type any path in the picker, or `/project <path>` |
| `/new` | | Start a new session |
| `/clear` | | Clear the current conversation |
| `/sandbox` | | Select the shell sandbox mode |
| `/browser` | | Choose the Chrome the AI's browser tools drive: your signed-in Chrome, or a separate test browser |
| `/recaps` | `/recap`, `/summary` | Turn session recaps on or off |
| `/mcp` | `/mcps` | Manage MCP servers |
| `/agents` | `/agent` | Manage custom sub-agents |
| `/schedule` | `/schedules` | View scheduled runs |
| `/remote-control` | | Remote control (Telegram and Slack bridges) |
| `/skills` | | List, toggle and inject bundled and project skills |
| `/review` | | Review recent changes |
| `/verify` | | Run local verification |
| `/commit-push` | | Commit and push |
| `/commit-pr` | | Commit and open a pull request |
| `/btw` | | Ask a side question without interrupting |
| `/update` | | Update cortex to the latest version |
| `/exit` | `/quit`, `/q` | Quit the CLI |

Slash commands work before a key exists, so setup and inspection commands stay reachable on the intro screen.

## Providers

| Provider | `--provider` id | Key environment variable | Default model |
|---|---|---|---|
| OpenRouter | `openrouter` (default) | `OPENROUTER_API_KEY` | `anthropic/claude-haiku-4.5` |
| Anthropic | `anthropic` | `ANTHROPIC_API_KEY` | `claude-sonnet-5` |
| OpenAI | `openai` | `OPENAI_API_KEY` | `gpt-5.4` |
| Google Gemini | `google` | `GEMINI_API_KEY` | `gemini-3.5-flash` |
| DeepSeek | `deepseek` | `DEEPSEEK_API_KEY` | first catalog model |
| Alibaba Qwen | `qwen` | `DASHSCOPE_API_KEY` | first catalog model |
| Xiaomi MiMo | `mimo` | `MIMO_API_KEY` | first catalog model |
| Cortex server providers | `dynamic` | `CORTEX_DYN_<SLUG>_KEY` per provider | `dp/<slug>/<model>` |
| Custom endpoint | `custom` | `OPENAI_COMPATIBLE_API_KEY` | requires `-m` |

### Models come from the Cortex catalog

Like Cortex Desktop, the model list is published by the Cortex server (`https://cortex-ide.app/api/v1/models/config/`, no sign-in needed) and cached in `~/.cortex/cli/model_config_cache.json`, so it works offline. Until the CLI has fetched it once, Cortex Desktop's cached copy is used, then each provider's built-in list. `/models` shows every catalog group (OpenRouter, Anthropic, OpenAI, Google, DeepSeek, Qwen, MiMo, plus server providers); picking a model switches to the provider that serves it, and asks for that provider's key first if it has none. Each provider remembers its own last model. `-m <model>` without `-P` routes the same way. `CORTEX_SERVER_URL` points the CLI at another Cortex server.

Server-defined providers (`/api/v1/providers/sync/`) appear as `dp/<slug>/<model>`. Their keys stay on this machine, one per provider (`CORTEX_DYN_<SLUG>_KEY`, or saved from the key dialog).

The OpenAI provider uses the chat completions API, so OpenAI compatible gateways and proxies work with it as well. The `custom` provider accepts any OpenAI compatible server (Ollama, LM Studio, vLLM, and similar):

```bash
cortex -P custom -u http://localhost:11434/v1 -m llama3.2
```


Aliases accepted by `--provider`: `gpt` (openai), `claude` (anthropic), `dashscope` or `alibaba` (qwen).

## Cortex account

Chat never needs an account: every provider uses your own key. The hosted services need a signed-in account with an active plan ($10/month or $80/year, https://cortex-ide.app/pricing/), as in Cortex Desktop:

- **Telegram** remote control (`/telegram`, `cortex telegram-bridge`).
- **Slack** remote control (`/slack`, `cortex slack-bridge`), the same channel over Socket Mode. The app needs a bot token (`xoxb-`) and an app token (`xapp-`); create it from the manifest in `src/slack/config.ts` (scope `chat:write`, `im:*`, `reactions:write`, `files:*`; event `message.im`; Socket Mode on). No public URL or inbound port is involved, and the Cortex server never sees Slack traffic. Pair with `pair CODE` in a DM, then prompts run here and terminal runs can be reported back (What to send). Voice clips sent to the DM are downloaded with the bot token, transcribed by the Cortex server (the plan's speech-to-text), and run as prompts — the same path as Telegram voice notes. Slack records voice as MP4 with a `video/mp4` mimetype, so the client recognizes it by the waveform/display type/file name and normalizes it to `audio/mp4`.
- **Telegram voice notes**: a voice message to your paired bot is transcribed by the server (English, Malayalam and the other languages you pick on the website's Voice input page) and sent to the agent as text, whichever provider you chat with.
- **Web search and web fetch** (`search_web`, `web_fetch`). Your own `SERPAPI_API_KEY` or `BRAVE_API_KEY` opens `search_web` without a plan, and a web tool from an MCP server you add is never locked.

```bash
cortex login             # opens your browser
cortex login --password  # no browser (servers, SSH)
cortex account           # email, plan, voice languages
cortex logout
```

The sign-in is shared with Cortex Desktop on the same computer (`~/.cortex/auth.json`): signing in with either app signs in both, and they count as one device. In the TUI the same is `/login`, `/account` and `/logout`. Set `telegram.audioInput.language` (e.g. `ml`, `en`, `auto`) to override the voice language.

## Configuration

Options:

| Flag | Meaning |
|---|---|
| `-P, --provider <id>` | Active provider (see table above) |
| `-k, --api-key <key>` | API key for the active provider (saved to settings) |
| `-u, --base-url <url>` | Override the provider base URL |
| `-m, --model <model>` | Model id (saved as your default) |
| `-p, --prompt <prompt>` | Run one prompt headlessly and exit |
| `-d, --directory <dir>` | Working directory |
| `-s, --session <id>` | Continue a saved session |

Environment variables: `CORTEX_PROVIDER` and `CORTEX_MODEL` pick what Cortex uses, `CORTEX_MAX_TOKENS` caps replies, and each provider has its own key variable (listed above) and base URL override named after it (`OPENAI_BASE_URL`, `ANTHROPIC_BASE_URL`, `OPENROUTER_BASE_URL`, `DEEPSEEK_BASE_URL`, `DASHSCOPE_BASE_URL`, `MIMO_BASE_URL`, `GEMINI_BASE_URL`). See `.env.example` for a full template. `CORTEX_DB_PATH` points the session store at a different SQLite file, which is handy for scripts and tests that should not touch `~/.cortex/cli/cortex.db`.

## One setup with Cortex Desktop

Desktop and the CLI read the same files under `~/.cortex/` (see `SHARED_STATE.md`). Pair Telegram or Slack in either app and the other sees it; MCP servers added in Desktop appear in the CLI without reconfiguration; skills installed in `~/.claude/skills`, `~/.agents/skills`, `~/.cortex/skills` or the project are discovered by both, with one shared ON/OFF state. The provider and default model are shared too.

Only one app runs a remote bridge: the first to start owns `~/.cortex/locks/<channel>.lock`, the other shows who holds it and offers Take over. This prevents Telegram 409s and Slack double-processing.

Settings files:

- User settings: `~/.cortex/cli/user-settings.json` (key, default model, provider, hooks, Telegram, Slack, MCP).
- Project settings: `<project>/.cortex/cli/settings.json` (model, sandbox, provider override).
- Project todos: `<project>/.cortex/cli/todos.json`.
- Project memory: `<project>/.cortex/memory/MEMORY.md` (auto-written from session recaps, plus the latest compaction checkpoint under "Conversation Summary"; injected into every prompt). When a conversation nears the model's context window (from the Cortex catalog), older messages are summarised into a checkpoint automatically; `/compact` does it on demand. Local only: add `.cortex/` to the project's `.gitignore` so it stays out of commits.

Project directories: the CLI creates the same `.cortex/` structure the Cortex IDE uses, so a project looks the same whether you open it in the IDE or in the terminal.

| Directory | Purpose |
| --- | --- |
| `<project>/.cortex/memory/` | Project memory: `MEMORY.md` and session checkpoints. |
| `<project>/.cortex/shots/` | Screenshots the agent takes to check its own work. |
| `<project>/.cortex/experiments/` | One off scripts the agent writes to test, verify or measure something. |

These three are created automatically the first time a session starts. They are scratch space for the agent, so keep them out of git along with the rest of `.cortex/`. The agent is told where they are and is asked not to drop that kind of file in the project root.

Session resume: starting the CLI creates a new session unless you pass `-s latest` (or `-s <id>`). To resume the latest session automatically on every start, set `"resumeLatest": true` in user settings.

Note: `~/.cortex` on its own belongs to the Cortex IDE. The CLI keeps all of its data under `~/.cortex/cli` and `<project>/.cortex/cli` (plus `<project>/.cortex/memory`, `<project>/.cortex/shots` and `<project>/.cortex/experiments`) so the two never collide.

## Tools

The agent can: run bash commands, read, write and edit files, search content with `grep`, find files with `glob`, track work with `todo_write`, ask you questions with `ask_user` (answered from the chat input or the terminal), delegate tasks to sub agents, manage schedules, query language servers, call MCP tools, and control the desktop (macOS). Destructive actions and shell commands can be confirmed or sandboxed (Shuru sandbox on macOS).

## Skills

The CLI ships the same 248 skills as the Cortex desktop app. They are embedded in the binary and unpacked once to `~/.cortex/cli/skills/<hash>/`, so an installed build never needs a sibling checkout.

Three layers are searched, lowest precedence first:

| Layer | Location |
|---|---|
| bundled | `~/.cortex/cli/skills/<hash>/`, unpacked for you on first run |
| user | `~/.agents/skills/<name>/SKILL.md` |
| project | `<repo>/.agents/skills/<name>/SKILL.md`, searched upward to the git root |

A skill with the same `name` in a higher layer replaces the lower one, so a project skill can override a bundled skill of the same name.

| Command | What it does |
|---|---|
| `/skills` | List every skill with per-scope counts and `[active]` markers |
| `/skills <name>` | Switch a skill on or off; the choice persists across restarts |
| `/skill <name> [instructions]` | Inject that skill into the conversation now |
| `/` then two or more characters | Matching skills appear as menu rows and inject on selection |

Active skills ride in the system prompt with their full `SKILL.md` body, so the model follows them without reading the file again. A skill can be named as written (`Code Review`) or by slug (`code-review`).

## Development

```bash
bun install        # dependencies
bun run typecheck  # tsc --noEmit
bun run test       # vitest suite
bun run lint       # biome check
bun run build      # compile to dist/
```

Tests run under Node through vitest; a small shim maps `bun:sqlite` to `node:sqlite` for the test runner only, while the CLI itself runs on Bun.

## License and attribution

MIT, see [LICENSE](./LICENSE). This project is a fork of [grok-cli](https://github.com/superagent-ai/grok-cli) by Vibe Kit, used under the MIT license.

Cortex CLI is not affiliated with, endorsed by, or sponsored by any model provider. Provider and model names are trademarks of their respective owners.
