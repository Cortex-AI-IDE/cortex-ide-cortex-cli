# Cortex CLI: full port plan (grok-cli → Cortex)

Status: **plan only, no work started.** Written 2026-11-30.
Hold point: Cortex Desktop is being changed right now. Re-read its provider
and auth code (Phase 0 checklist) before starting Phase 3 or later.

## Goal

Turn this grok-cli fork into **Cortex CLI**, the terminal sibling of Cortex
Desktop:

1. No `grok` / `xai` / `superagent` branding left in files, folders, symbols,
   strings, binaries, docs or install scripts.
2. The same provider mechanism as Cortex Desktop: built-in BYOK providers plus
   **server-defined dynamic providers** (`dp/<slug>/<model>`) synced from
   `cortex-ide.app`.
3. Sign in to the Cortex account like Desktop does (browser loopback login,
   tokens in `~/.cortex/auth.json`), so the subscription, Cortex-paid services
   (web search, speech, OCR, embeddings) and usage sync work the same way.
4. A Claude Code-style startup screen: logo, account and model status,
   recent sessions, tips, `/` commands. `/plan` is a first-class command.

## What exists today (facts this plan relies on)

### This repo
- **58 tracked files** mention grok/xai. Folder `src/grok/` (13 files) and
  `src/audio/stt/grok-stt.ts` carry the name in their paths.
- Symbols: `XaiProvider`, `XaiChatModel`, `XaiResponsesModel`, `createXai`,
  `GrokSttEngine*`, `GrokRuntimeModel`, `DEFAULT_MODEL = "grok-4.3"`.
- xAI-only features: `search_web` / `search_x` (xAI live search),
  `generate_image` / `generate_video` (grok-imagine), the `--batch-api` flag
  (xAI Batch API), speech-to-text (`api.x.ai/v1`), and the `xai` provider being
  the default with key `CORTEX_API_KEY`.
- Upstream links: `install-manager.ts` (`superagent-ai/grok-cli`), `install.sh`,
  `.github/workflows/release.yml` (`grok-linux-x64`, `grok-darwin-arm64`,
  `grok-windows-x64.exe`), README, CHANGELOG.
- Test fixtures use names like `grok-test-model`, `grok-home-`, `grok-trust-*`.
- Providers: `src/providers/registry.ts`, a static `PROVIDER_REGISTRY`
  (xai, openai, anthropic, openrouter, deepseek, qwen, mimo, custom). Keys come
  from env vars or `~/.cortex/cli/user-settings.json` in plain text.
- Home screen: `src/ui/app.tsx` around line 3615 (`HeroLogo`, `INTRO_TITLE`,
  `INTRO_SETUP_HINT`, `INTRO_SHORTCUTS`), shown only when there is no chat.

### Cortex Desktop (`cortex_desktop_linux/cortex_desktop_linux`, Python/Qt)
- Built-in providers in `src/ai/providers/`: openai, anthropic, deepseek,
  google, mimo, openrouter, alibaba (Qwen), siliconflow. **No xAI.**
- Dynamic providers in `src/ai/dynamic_providers.py` + `providers/dynamic_provider.py`:
  - `GET /api/v1/providers/sync/?ide_version=` with `If-None-Match` (304 when
    unchanged); cached at `~/.cortex/dynamic_providers_cache.json`; usable offline;
    refetched no more than every 120 s.
  - Provider spec: `slug, name, base_url, api_style (only openai_chat),
    auth_style (bearer|header|none), auth_header_name, models_path,
    extra_headers, extra_body, models[]`.
  - Model spec: `model_id, name, context_window, max_output_tokens,
    supports_vision/tools/thinking, extra_body, price_in/out, is_free`.
  - Model ids `dp/<slug>/<upstream>`; key name `dyn_<slug>`; env override
    `CORTEX_DYN_<SLUG>_KEY`. Keys never leave the machine.
  - Private providers: `GET/POST /mine/`, `PATCH/DELETE /mine/<slug>/`,
    `PUT /mine/<slug>/models/`, `POST /mine/<slug>/submit/`.
- Model catalog: `GET /api/v1/models/config/?ide_version=` (ETag).
- Auth (`src/core/cortex_api.py`, `login_gate.py`): loopback login on
  `127.0.0.1:18923`, `/auth/login/` → browser → `/auth/callback/`; tokens in
  `~/.cortex/auth.json` (0600), refresh on 401, `~/.cortex/device_id`;
  headers `Authorization: Bearer`, `X-Cortex-Version`, `X-Cortex-Platform`.
  Startup never blocks on the network.
- Keys: `src/core/key_manager.py`, encrypted vault with the master secret in
  the OS keyring.

### Cortex server (`cortex-djnago-main`, Django)
- Routes above all exist (`api/urls.py`, `providers/urls.py`).
- Cortex-paid services: `POST /api/v1/proxy/chat/` with
  `service = web_search | speech_to_text | speech_token | mistral_ocr |
  siliconflow_embeddings`, gated by the `license_key` from
  `/billing/subscription/`.
- `ActiveSession.ClientType` (`cortex/account/models.py:142`) knows `ide`
  but has no CLI value. The provider and model version gates read
  `ide_version`, which is a desktop version number (3.0.x).
- LLM traffic never goes through the server (BYOK).

## Decisions to confirm before starting

1. **Keep xAI as a provider or drop it?** Desktop has none. Recommendation:
   remove it from the built-ins and, if wanted, add it back later as a
   server-defined dynamic provider (it speaks OpenAI chat format). That removes
   `@ai-sdk/xai` and every xAI-only code path.
2. **xAI-only tools.** Recommendation: `search_web` → server `web_search`
   proxy (subscription); drop `search_x`; drop `generate_image`/`generate_video`
   for now; drop `--batch-api`; speech-to-text → server `speech_to_text` proxy.
3. **Login required?** Recommendation: optional, like Desktop's "Skip for
   now". BYOK built-ins keep working signed out; dynamic providers, web search,
   voice and usage sync need sign-in.
4. **Key storage.** Recommendation: OS keyring (Secret Service / Keychain /
   Credential Manager) with a 0600 file fallback. Do **not** share Desktop's
   encrypted vault format in v1. A shared store is a later step once both
   sides agree on it.
5. **Version gating.** The CLI has its own version (1.x). Recommendation: the
   server learns a `client=cli` + `cli_version` pair with its own minimums
   rather than the CLI pretending to be IDE 3.0.x.
6. **Product name / binary.** `cortex` binary, npm package `cortex-cli`,
   GitHub repo under the Cortex org (needs the real repo name).
7. **Default provider/model** when nothing is configured (suggest the first
   ready provider, else open the provider picker).

## Phases

Each phase ends green: `bun run typecheck`, `bun run test`, `bun run lint`.

### Phase 0: Baseline (small)
- Commit or shelve the ~60 uncommitted changes on `main`, then branch
  `port/cortex`.
- Record the baseline test/typecheck results.
- Before Phase 3: re-read Desktop `dynamic_providers.py`, `dynamic_provider.py`,
  `cortex_api.py`, `login_gate.py` and the server `providers/` app for changes
  made since 2026-11-30.

### Phase 1: Rebrand: names, paths, symbols (mechanical, large diff)
- `git mv src/grok → src/llm` (or `src/model`), `grok-stt.ts → cortex-stt.ts`
  (or remove it in Phase 4), and the matching tests.
- Rename symbols: `Xai*` → provider-neutral names, `GrokStt*` → `CortexStt*`,
  `GrokRuntimeModel` → `RuntimeModel`.
- Strings: help text, UI copy, system prompt, error messages, temp-dir prefixes
  in tests (`grok-home-` → `cortex-home-`).
- Install/release: `install.sh`, `release.yml` artifact names
  (`cortex-linux-x64`, `cortex-darwin-arm64`, `cortex-windows-x64.exe`),
  `install-manager.ts` repo constant, update-checker URL.
- Docs: README, CHANGELOG (new entry, keep history), AGENTS.md, CLAUDE.md,
  `.env.example`, `.agents/skills/*` mentions.
- **Done when** `git grep -iE 'grok|xai|x\.ai|superagent'` returns only
  deliberate leftovers (CHANGELOG history, licence/attribution NOTICE).
- Keep an attribution NOTICE for the upstream MIT project.

### Phase 2: Remove or replace xAI-only features (per decisions 1–2)
- Drop the `xai` entry from `PROVIDER_REGISTRY` and `@ai-sdk/xai`.
- Remove `search_x`, `generate_image`, `generate_video`, `--batch-api`,
  `src/llm/batch.ts`, `media.ts` and their tests (or stub them behind a
  capability flag if kept).
- Make every tool provider-neutral; nothing assumes `providerOptions.xai`.
- Migrate settings: old top-level `apiKey` (xai) is dropped with a one-line
  notice; `CORTEX_API_KEY` gets a new meaning (see Phase 3) or is retired.

### Phase 3: Cortex account and server client (new `src/cortex/`)
- `src/cortex/api-client.ts`: base URL `https://cortex-ide.app`, overridable by
  settings `server.url` and `CORTEX_SERVER_URL`; headers `Authorization`,
  `X-Cortex-Version`, `X-Cortex-Platform`, `X-Cortex-Client: cli`; refresh once
  on 401; ETag helpers.
- `src/cortex/auth.ts`: loopback login (use a different port from Desktop's
  18923, or pick a free port and send `redirect_uri`), `--device-code`-style
  fallback for SSH/headless (paste the code), credentials login, logout,
  `me`. Tokens in `~/.cortex/auth.json`. Coordinate with Desktop so the two
  do not overwrite each other's session: decide shared file vs.
  `~/.cortex/cli/auth.json` (recommendation: separate file, separate device
  session).
- `~/.cortex/device_id` reused if it exists.
- Startup never blocks on the network (same rule as Desktop's `login_gate`).
- Commands: `cortex login`, `cortex logout`, `cortex whoami`; slash
  `/login`, `/logout`, `/account`.
- **Server work (cortex-djnago-main):**
  - Add `ClientType.CLI = "cli"` plus a migration; accept `client=cli` on
    `/auth/login/` and `/auth/callback/`; show "Cortex CLI" on the
    authorize page and the devices list.
  - Version gate: accept `cli_version` (or `X-Cortex-Client` +
    `X-Cortex-Version`) in `providers/sync` and `models/config`, with a
    separate CLI minimum.
  - Decide whether a CLI device counts toward the 2-device limit.
  - Tests for each in the server's existing test style.

### Phase 4: Provider mechanism parity with Desktop
- Restructure `src/providers/`:
  - `builtin.ts`: openai, anthropic, deepseek, google (new), mimo, openrouter,
    qwen/alibaba, siliconflow (new), custom, mirroring Desktop's list.
  - `dynamic.ts`: a port of `dynamic_providers.py`: sync with ETag, cache at
    `~/.cortex/cli/dynamic_providers_cache.json`, offline load, the same
    spec-cleaning rules (slug regex, `openai_chat` only, auth styles,
    forbidden body keys), `dp/<slug>/<model>` ids, `dyn_<slug>` keys,
    `CORTEX_DYN_<SLUG>_KEY` env override, `hidden_by_version` warning.
  - One generic driver built on `@ai-sdk/openai-compatible` that turns a spec
    into a model (`base_url`, auth header, `extra_headers`, merged
    `extra_body`).
  - `catalog.ts`: merges built-ins, `/models/config/` groups and dynamic
    providers into one list with limits, pricing, vision/tools/thinking flags.
- `src/providers/keys.ts`: keyring storage (decision 4), env var first.
- UI: a `/model` picker grouped by provider (ready vs. needs key), `/providers`
  to add keys, `/providers mine` for private providers (list/create/push
  models/submit, same endpoints as Desktop).
- `cortex models` lists everything, including dynamic providers.
- Compaction and context limits read from the catalog, not hard-coded xAI
  numbers.

### Phase 5: Cortex-paid services through the server
- `search_web` tool → `POST /api/v1/proxy/chat/ {service: "web_search"}` with
  the `license_key`; clear message when signed out or without a plan.
- Speech-to-text (Telegram voice notes, voice input) → `speech_to_text`.
- Usage deltas → `POST /api/v1/usage/sync/` (batched, on exit and on a timer).
- Optional later: OCR for PDFs/images, embeddings for a semantic index.

### Phase 6: Startup / home screen (Claude Code-style)
- Replace the starfield hero with a compact Cortex header: logo, version,
  signed-in account and plan (or "Not signed in, /login"), active
  provider/model, cwd and sandbox state.
- Panels: recent sessions (resume with one key), tips, and a short
  command list (`/plan`, `/model`, `/login`, `/init`, `/help`).
- First-run flow: no provider ready → provider picker → paste key, or sign in
  to unlock dynamic providers.
- Workspace trust prompt stays first, as now.
- `/plan`: a first-class planning mode (plan → approve → execute), building
  on the existing `generate_plan` tool and `src/ui/plan.tsx`.
- Matches Desktop's look: share the Cortex palette in `src/ui/theme.ts`.

### Phase 7: Packaging, release, docs
- `release.yml`: Cortex artifact names, checksums, GitHub releases under the
  Cortex repo; optional `.deb`/`.rpm` served like Desktop's
  `/api/v1/download/linux/`.
- Update check against the server `/api/v1/version/check/?current=&client=cli`
  (server work) or GitHub releases.
- README rewrite, CHANGELOG 2.0.0 entry (breaking: xAI removed, new auth),
  migration notes for existing grok-cli users (`~/.grok` → `~/.cortex/cli`
  if any old paths remain).
- Add the CLI to the server's download page and the workspace
  `PROJECT_INDEX.md` wire-contract table.

## Order and size

| Phase | Depends on | Size | Touches server |
|---|---|---|---|
| 0 Baseline | — | S | no |
| 1 Rebrand | 0 | L (mechanical) | no |
| 2 Remove xAI-only | 1 | M | no |
| 3 Account + client | 2, Desktop settled | M | **yes** |
| 4 Providers | 3 | L | small (version gate) |
| 5 Paid services | 3 | M | no (routes exist) |
| 6 Home screen + /plan | 4 | M | no |
| 7 Release + docs | all | S | small |

Phases 1–2 can start any time; they don't depend on Desktop. Phases 3–5
should wait until the current Desktop work is finished, then re-check the
contract (Phase 0 checklist).

## Risks
- **Shared `~/.cortex/`**: Desktop already owns `auth.json`,
  `device_id`, `dynamic_providers_cache.json`. Use `~/.cortex/cli/` for
  everything the CLI writes, except a deliberately shared `device_id`.
- **Device limit**: a CLI session could push a user's Desktop off the 2-device
  limit unless the server counts CLI separately.
- **Loopback port clash** with a running Desktop on 18923.
- **Headless/SSH login**: no browser, so a paste-the-code fallback is needed.
- **Big rename diff vs. uncommitted work**: commit first (Phase 0) or the
  rename will tangle with the 60 pending files.
- **Telegram bridge** uses xAI STT today; it breaks until Phase 5 lands
  unless Phase 2 leaves a temporary provider-neutral path.
