# AGENTS.md

## Cursor Cloud specific instructions

### Overview

Cortex CLI (`cortex-cli`) is a single-package TypeScript CLI tool, no databases, Docker, or background services beyond the optional schedule daemon. See `README.md` for full documentation and usage.

### Quick reference


| Action        | Command                                                               |
| ------------- | --------------------------------------------------------------------- |
| Install deps  | `bun install` (installs Husky; pre-commit runs Biome on staged files) |
| Run from src  | `bun run dev`                                                         |
| Typecheck     | `bun run typecheck`                                                   |
| Lint          | `bun run lint` (Biome)                                                |
| Tests         | `bun run test` (vitest); `bun run test:coverage` enforces the coverage floor |
| Build         | `bun run build`                                                       |
| Run built CLI | `bun dist/index.js`                                                   |
| Headless mode | `bun dist/index.js --prompt "..." --max-tool-rounds N`                |
| CLI help      | `bun dist/index.js --help`                                            |


CI runs format check, Biome lint, typecheck, the test suite with coverage thresholds, and a standalone binary build (`.github/workflows/typecheck.yml`).

### Environment

- **Bun** must be installed (not pre-installed on Cloud VMs). The update script handles this.
- A provider API key is required for API calls (for example `OPENROUTER_API_KEY`, `OPENAI_API_KEY`, `ANTHROPIC_API_KEY`, `DEEPSEEK_API_KEY`). Set the key for the active provider as a secret. The active provider comes from `CORTEX_PROVIDER`, the `--provider` flag, or settings.