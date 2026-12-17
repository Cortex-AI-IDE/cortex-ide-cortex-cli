#!/usr/bin/env bun
import { InvalidArgumentError, program } from "commander";
import * as dotenv from "dotenv";
import readline from "readline";
import packageJson from "../package.json";
import { loadSession } from "./account/auth-store";
import { getMe } from "./account/client";
import { describeAccount, type LoginResult, loginWithBrowser, loginWithPassword, logout } from "./account/login";
import { Agent } from "./agent/agent";
import { completeDelegation, failDelegation, loadDelegation } from "./agent/delegations";
import {
  createHeadlessJsonlEmitter,
  type HeadlessOutputFormat,
  isHeadlessOutputFormat,
  renderHeadlessChunk,
  renderHeadlessPrelude,
} from "./headless/output";
import { normalizeModelId } from "./llm/models";
import {
  getCatalogSource,
  getServerUrl,
  modelsForProvider,
  providerForModel,
  refreshCatalog,
} from "./providers/catalog";
import { refreshDynamicProviders } from "./providers/dynamic";
import { PROVIDER_REGISTRY, requireProviderId } from "./providers/registry";
import { runSlackHeadlessBridge } from "./slack/headless-bridge";
import { runTelegramHeadlessBridge } from "./telegram/headless-bridge";
import { startScheduleDaemon } from "./tools/schedule";
import { installWidthPadding, makeWidthPadder, openTuiClusterWidth, probeWidthRules } from "./ui/text-width";
import { processAtMentions } from "./utils/at-mentions.js";
import { deferStartupTask } from "./utils/deferred-task";
import { runScriptManagedUninstall } from "./utils/install-manager";
import { createLogger } from "./utils/logger";
import { approveProjectMcpServers } from "./utils/mcp-trust";
import { getPerfTrace } from "./utils/perf-trace";
import {
  cleanApiKey,
  getApiKey,
  getBaseURL,
  getCurrentSandboxMode,
  getCurrentSandboxSettings,
  getModelApiKey,
  getProviderId,
  getSlackAppToken,
  getSlackBotToken,
  getTelegramBotToken,
  loadResumeLatest,
  loadUnapprovedProjectMcpServers,
  mergeSandboxSettings,
  type SandboxMode,
  type SandboxSettings,
  saveModelSelection,
  saveProviderApiKey,
} from "./utils/settings";
import { setTerminalTitle } from "./utils/terminal-title";
import { parseMaxToolRounds } from "./utils/tool-rounds";
import { routeProcessWarningsToLog } from "./utils/tui-warnings";
import { runSelfUpdate } from "./utils/update-check";
import { createUpdateProgressReporter } from "./utils/update-progress";
import {
  buildWorkspaceTrustPrompt,
  getWorkspaceTrustDecision,
  getWorkspaceTrustPath,
  isRecognizedTrustAnswer,
  isShuruSandboxSupported,
  resolveWorkspaceTrustPromptAnswer,
  saveWorkspaceTrustDecision,
} from "./utils/workspace-trust";
import { buildVerifyPrompt, getVerifyCliError } from "./verify/entrypoint";

dotenv.config();

// --debug can appear anywhere in argv. Commander only binds it to the command
// that declares the option, so read it directly for logger initialization.
const debugEnabled = process.argv.includes("--debug");
const bootStart = Date.now();
const logger = createLogger({
  debug: debugEnabled,
  argv: process.argv.slice(2),
  version: packageJson.version,
});

// Brand the terminal tab/window before OpenTUI takes the screen.
setTerminalTitle(process.cwd().split(/[\\/]/).filter(Boolean).pop() ?? "Cortex");

const exitCleanlyOnSigterm = () => {
  logger.info({ event: "cli_signal", signal: "SIGTERM" });
  process.exit(0);
};

process.on("SIGTERM", exitCleanlyOnSigterm);

process.on("uncaughtException", (err) => {
  logger.fatal("cli_fatal", err);
  console.error("Fatal:", err.message);
  process.exit(1);
});

process.on("unhandledRejection", (reason) => {
  logger.fatal("cli_unhandled_rejection", reason);
  console.error("Unhandled rejection:", reason);
  process.exit(1);
});

process.on("exit", (code) => {
  const perf = getPerfTrace().snapshot();
  if (perf.flushes > 0) logger.debug({ event: "cli_perf_trace", ...perf });
  logger.info({ event: "cli_exit", code });
});

async function startInteractive(
  apiKey: string | undefined,
  baseURL: string,
  model: string | undefined,
  maxToolRounds: number,
  sandboxMode: SandboxMode,
  sandboxSettings: SandboxSettings,
  session?: string,
  initialMessage?: string,
) {
  const agent = new Agent(apiKey, baseURL, model, maxToolRounds, { session, sandboxMode, sandboxSettings });
  const { createCliRenderer } = await import("@opentui/core");
  const { createRoot } = await import("@opentui/react");
  const { createElement } = await import("react");
  const { App } = await import("./ui/app");

  // Ask the terminal how it sizes complex scripts before OpenTUI takes the
  // screen (ui/text-width.ts); null means it already agrees with OpenTUI.
  // CORTEX_NO_WIDTH_FIX=1 turns it off.
  const widthRules = process.env.CORTEX_NO_WIDTH_FIX ? null : await probeWidthRules();

  // Process warnings (e.g. MaxListenersExceededWarning) print to stderr by
  // default, which paints over the TUI — a warning once landed right on the
  // composer. While the UI owns the terminal they go to the log file instead.
  routeProcessWarningsToLog(logger);

  const renderer = await createCliRenderer({
    exitOnCtrlC: false,
    // Lets terminals (Kitty, iTerm2, WezTerm, …) report Command as `super` on KeyEvent — needed for ⌘C in the TUI.
    useKittyKeyboard: {
      disambiguate: true,
      alternateKeys: true,
    },
  });

  // Every mounted useTerminalDimensions subscriber (app, composer, one per
  // DiffView in the transcript) holds a legitimate "resize" listener that is
  // removed on unmount. Long sessions legitimately exceed EventEmitter's
  // default cap of 10, so the cap is lifted rather than the fan-out reduced.
  renderer.setMaxListeners(0);

  // Sized with "unicode": OpenTUI draws its screen buffers that way whatever
  // the text buffers use, and the padding has to match what reaches the screen.
  if (widthRules)
    installWidthPadding(makeWidthPadder(widthRules, openTuiClusterWidth("unicode", renderer.nativeScene)));

  // OpenTUI may clear the title when it enters the alternate screen; set it
  // again after the renderer owns the terminal.
  setTerminalTitle(process.cwd().split(/[\\/]/).filter(Boolean).pop() ?? "Cortex");

  const onExit = () => {
    // Don't hold the exit for a recap still being written; give it a moment, then go.
    void agent.cleanup({ recapTimeoutMs: 1500 }).finally(() => {
      renderer.destroy();
      process.exit(0);
    });
  };

  process.env.CORTEX_TUI = "1";
  createRoot(renderer).render(
    createElement(App, {
      agent,
      startupConfig: {
        apiKey,
        baseURL,
        model: agent.getModel(),
        maxToolRounds,
        sandboxMode,
        sandboxSettings,
        version: packageJson.version,
      },
      initialMessage,
      onExit,
    }),
  );
  logger.debug({ event: "cli_first_frame_scheduled", elapsedMs: Date.now() - bootStart });

  // Catalog and server providers are optional: the picker fills in when they
  // land. Starting them after render keeps the first frame off the network path.
  deferStartupTask(() => {
    logger.debug({ event: "cli_catalog_refresh_start" });
    return Promise.all([
      refreshCatalog({ clientVersion: packageJson.version }),
      refreshDynamicProviders(getServerUrl(), { clientVersion: packageJson.version }),
    ]).then((values) => {
      logger.debug({ event: "cli_catalog_refresh_done", catalog: values[0], providers: values[1] });
    });
  });
}

async function runHeadless(
  prompt: string,
  apiKey: string,
  baseURL: string,
  model: string | undefined,
  maxToolRounds: number,
  sandboxMode: SandboxMode,
  sandboxSettings: SandboxSettings,
  format: HeadlessOutputFormat,
  session?: string,
) {
  const agent = new Agent(apiKey, baseURL, model, maxToolRounds, {
    session,
    sandboxMode,
    sandboxSettings,
  });
  const prelude = renderHeadlessPrelude(format, agent.getSessionId() || undefined);
  if (prelude.stdout) process.stdout.write(prelude.stdout);
  if (prelude.stderr) process.stderr.write(prelude.stderr);

  try {
    const { enhancedMessage } = processAtMentions(prompt, process.cwd());

    if (format === "json") {
      const { observer, consumeChunk, flush } = createHeadlessJsonlEmitter(agent.getSessionId() || undefined);
      for await (const chunk of agent.processMessage(enhancedMessage, observer)) {
        const writes = consumeChunk(chunk);
        if (writes.stdout) process.stdout.write(writes.stdout);
        if (writes.stderr) process.stderr.write(writes.stderr ?? "");
      }
      const tail = flush();
      if (tail.stdout) process.stdout.write(tail.stdout);
      if (tail.stderr) process.stderr.write(tail.stderr ?? "");
      return;
    }

    for await (const chunk of agent.processMessage(enhancedMessage)) {
      const writes = renderHeadlessChunk(chunk);
      if (writes.stdout) process.stdout.write(writes.stdout);
      if (writes.stderr) process.stderr.write(writes.stderr);
    }
  } finally {
    await agent.cleanup();
  }
}

function changeDirectoryOrExit(directory: string | undefined) {
  if (!directory) {
    return;
  }

  try {
    process.chdir(directory);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error(`Cannot change to directory ${directory}: ${msg}`);
    process.exit(1);
  }
}

type CliOptions = Record<string, string | boolean | undefined>;

function stringOption(value: string | boolean | undefined): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function collect(value: string, prev: string[]): string[] {
  return [...prev, value];
}

function resolveCliSandboxMode(value: string | boolean | undefined): SandboxMode | undefined {
  if (value === true) return "shuru";
  if (value === false) return "off";
  return undefined;
}

function hasExplicitSandboxOption(options: CliOptions): boolean {
  return options.sandbox === true || options.sandbox === false;
}

async function promptWorkspaceTrust(
  cwd: string,
  sandboxSupported = isShuruSandboxSupported(),
): Promise<ReturnType<typeof resolveWorkspaceTrustPromptAnswer>> {
  const message = buildWorkspaceTrustPrompt({ cwd, sandboxSupported });

  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await new Promise<string>((resolve) => {
      rl.question(message, resolve);
    });
    const decision = resolveWorkspaceTrustPromptAnswer(answer, sandboxSupported);
    if (!decision.quit && !isRecognizedTrustAnswer(answer)) {
      process.stderr.write(
        [
          "",
          "  That was not one of the options, so the default was used.",
          `  Saved for ${cwd}. To be asked again, delete:`,
          `    ${getWorkspaceTrustPath()}`,
          "",
        ].join("\n"),
      );
    }
    return decision;
  } finally {
    rl.close();
  }
}

/**
 * Project MCP definitions are repo-committed and would spawn on the host.
 * Offer an explicit, remembered approval before the first connect; skipping
 * leaves them disabled (the agent surfaces a warning on the first turn).
 */
async function promptProjectMcpApproval(): Promise<void> {
  const pending = loadUnapprovedProjectMcpServers();
  if (pending.length === 0) return;
  if (!process.stdin.isTTY || !process.stderr.isTTY) return;

  const lines = ["", "This folder defines MCP servers that would run on your machine:", ""];
  for (const server of pending) {
    const detail =
      server.transport === "stdio"
        ? `${server.command ?? ""} ${(server.args ?? []).join(" ")}`.trim()
        : (server.url ?? server.transport);
    lines.push(`  ${server.id}: ${detail}`);
  }
  lines.push(
    "",
    "Approve them for this folder? The answer is saved; a changed command asks again.",
    "",
    "  [y] Approve and remember",
    "  [n] Skip — these servers stay disabled       (default)",
    "",
    "Choice [y/N]: ",
  );

  const rl = readline.createInterface({ input: process.stdin, output: process.stderr });
  try {
    const answer = await new Promise<string>((resolve) => {
      rl.question(lines.join("\n"), resolve);
    });
    const normalized = answer.trim().toLowerCase();
    if (normalized === "y" || normalized === "yes") {
      approveProjectMcpServers(pending);
    }
  } finally {
    rl.close();
  }
}

async function resolveWorkspaceTrustSandboxMode(sandboxMode: SandboxMode, options: CliOptions): Promise<SandboxMode> {
  if (sandboxMode === "shuru" || hasExplicitSandboxOption(options)) return sandboxMode;
  if (process.env.CORTEX_TRUST_WORKSPACE) return sandboxMode;

  const cwd = process.cwd();
  const saved = getWorkspaceTrustDecision(cwd);
  if (saved) return saved;
  if (!process.stdin.isTTY || !process.stderr.isTTY) return sandboxMode;

  const decision = await promptWorkspaceTrust(cwd);
  if (decision.quit) {
    process.stderr.write("\nCortex did not start. Nothing in this folder was changed.\n");
    process.exit(0);
  }
  if (decision.remember) saveWorkspaceTrustDecision(cwd, decision.sandboxMode);
  return decision.sandboxMode;
}

function applyProviderOption(options: CliOptions): void {
  const provider = stringOption(options.provider);
  if (provider) {
    try {
      process.env.CORTEX_PROVIDER = requireProviderId(provider);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  } else {
    // Like Desktop, a model picks its provider: `-m claude-opus-5-5` alone
    // routes to Anthropic, `-m x-ai/grok-4.7` to OpenRouter.
    const model = stringOption(options.model);
    const owner = model && !process.env.CORTEX_PROVIDER ? providerForModel(normalizeModelId(model)) : undefined;
    if (owner) process.env.CORTEX_PROVIDER = owner;
  }
}

async function runBackgroundDelegation(jobPath: string, options: CliOptions) {
  applyProviderOption(options);
  let output = "";
  let agent: Agent | undefined;

  try {
    const delegation = await loadDelegation(jobPath);
    const apiKey = cleanApiKey(stringOption(options.apiKey) || "") || getApiKey();
    if (!apiKey) {
      const providerId = getProviderId();
      throw new Error(
        `API key required for the ${providerId} provider. Set ${PROVIDER_REGISTRY[providerId].apiKeyEnv}, use --api-key, or save it to ~/.cortex/cli/user-settings.json.`,
      );
    }

    const baseURL = stringOption(options.baseUrl) || getBaseURL();
    const explicitModel = stringOption(options.model) || delegation.model;
    const model = explicitModel ? normalizeModelId(explicitModel) : undefined;
    const maxToolRounds =
      parseInt(stringOption(options.maxToolRounds) || String(delegation.maxToolRounds), 10) || delegation.maxToolRounds;
    const sandboxMode = resolveCliSandboxMode(options.sandbox) || delegation.sandboxMode || getCurrentSandboxMode();
    const sandboxSettings = mergeSandboxSettings(getCurrentSandboxSettings(), delegation.sandboxSettings);
    agent = new Agent(apiKey, baseURL, model, maxToolRounds, {
      persistSession: false,
      sandboxMode,
      sandboxSettings,
    });
    const result = await agent.runTaskRequest({
      agent: delegation.agent,
      description: delegation.description,
      prompt: delegation.prompt,
    });

    output = (result.output || "").trim();

    if (!result.success) {
      await failDelegation(jobPath, result.output || result.error || "Background delegation failed.", output);
      return;
    }

    await completeDelegation(jobPath, output, result.task?.summary);
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    try {
      await failDelegation(jobPath, msg, output);
    } catch {
      // Best effort — background tasks should fail silently if persistence is unavailable.
    }
    process.exit(1);
  } finally {
    await agent?.cleanup();
  }
}

function resolveConfig(options: CliOptions) {
  applyProviderOption(options);
  const providerId = getProviderId();
  const baseURL = stringOption(options.baseUrl) || getBaseURL();
  const explicitModel = stringOption(options.model);
  const model = explicitModel ? normalizeModelId(explicitModel) : undefined;
  // Server-defined providers keep one key per provider, so the key follows the model.
  const apiKey =
    cleanApiKey(stringOption(options.apiKey) || "") || (model ? getModelApiKey(providerId, model) : getApiKey());
  let maxToolRounds: number;
  try {
    maxToolRounds = parseMaxToolRounds(stringOption(options.maxToolRounds));
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
  const sandboxMode = resolveCliSandboxMode(options.sandbox) || getCurrentSandboxMode();

  const cliOverrides: SandboxSettings = {};
  if (options.allowNet === true) cliOverrides.allowNet = true;
  const allowHostValue = options.allowHost;
  if (Array.isArray(allowHostValue) && allowHostValue.length > 0) {
    cliOverrides.allowedHosts = allowHostValue as string[];
    if (!cliOverrides.allowNet) cliOverrides.allowNet = true;
  }
  const portValue = options.port;
  if (Array.isArray(portValue) && portValue.length > 0) {
    cliOverrides.ports = portValue as string[];
  }
  const sandboxSettings = mergeSandboxSettings(getCurrentSandboxSettings(), cliOverrides);

  if (typeof options.apiKey === "string") saveProviderApiKey(providerId, options.apiKey);
  if (typeof options.model === "string") saveModelSelection(providerId, options.model);

  return { apiKey, baseURL, model, maxToolRounds, sandboxMode, sandboxSettings };
}

function requireApiKey(apiKey: string | undefined): string {
  if (!apiKey) {
    const providerId = getProviderId();
    console.error(
      `Error: API key required for the ${providerId} provider. Set ${PROVIDER_REGISTRY[providerId].apiKeyEnv} env var, use --api-key, or save to ~/.cortex/cli/user-settings.json`,
    );
    process.exit(1);
  }

  return apiKey;
}

function parseHeadlessOutputFormat(value: string): HeadlessOutputFormat {
  if (isHeadlessOutputFormat(value)) {
    return value;
  }

  throw new InvalidArgumentError(`Invalid headless format "${value}". Expected "text" or "json".`);
}

program
  .name("cortex")
  .description("Cortex CLI, a BYOK AI coding agent with multi-provider support, built with Bun and OpenTUI")
  .version(packageJson.version)
  .argument("[message...]", "Initial message to send")
  .option("-k, --api-key <key>", "API key for the selected provider")
  .option("-P, --provider <id>", "AI provider: openrouter, anthropic, openai, google, deepseek, qwen, mimo")
  .option("-u, --base-url <url>", "API base URL")
  .option("-m, --model <model>", "Model to use")
  .option("-d, --directory <dir>", "Working directory", process.cwd())
  .option("-p, --prompt <prompt>", "Run a single prompt headlessly")
  .option("--verify", "Run the built-in verify flow headlessly")
  .option("--format <format>", "Headless output format: text or json", parseHeadlessOutputFormat, "text")
  .option("--sandbox", "Run agent shell commands inside a Shuru sandbox")
  .option("--no-sandbox", "Run agent shell commands directly on the host")
  .option("--allow-net", "Enable network access inside the Shuru sandbox")
  .option("--allow-host <pattern>", "Restrict sandbox network to specific hosts (repeatable)", collect, [])
  .option("--port <mapping>", "Forward a host port to sandbox guest (HOST:GUEST, repeatable)", collect, [])
  .option("-s, --session <id>", "Continue a saved session by id, or use 'latest'")
  .option("--background-task-file <path>", "Run a persisted background delegation")
  .option("--max-tool-rounds <n>", "Max tool execution rounds", "400")
  .option("--debug", `Write verbose diagnostics to ${logger.filePath}`)
  .option("--update", "Update cortex to the latest version and exit")
  .action(async (message: string[], options) => {
    logger.debug({ event: "cli_action", mode: "root", debug: debugEnabled });
    if (options.update) {
      await runUpdateAndExit();
    }

    changeDirectoryOrExit(options.directory);

    if (options.backgroundTaskFile) {
      logger.debug({ event: "cli_mode", mode: "background_delegation" });
      await runBackgroundDelegation(options.backgroundTaskFile, options);
      return;
    }

    const config = resolveConfig(options);
    logger.debug({
      event: "cli_config",
      provider: getProviderId(),
      model: config.model ?? null,
      sandboxMode: config.sandboxMode,
      maxToolRounds: config.maxToolRounds,
    });

    if (options.verify) {
      const verifyError = getVerifyCliError({ hasPrompt: Boolean(options.prompt), hasMessageArgs: message.length > 0 });
      if (verifyError) {
        console.error(verifyError);
        process.exit(1);
      }

      await runHeadless(
        buildVerifyPrompt(process.cwd()),
        requireApiKey(config.apiKey),
        config.baseURL,
        config.model,
        config.maxToolRounds,
        config.sandboxMode,
        config.sandboxSettings,
        options.format,
        options.session,
      );
      return;
    }

    if (options.prompt) {
      logger.debug({ event: "cli_mode", mode: "headless" });
      await runHeadless(
        options.prompt,
        requireApiKey(config.apiKey),
        config.baseURL,
        config.model,
        config.maxToolRounds,
        config.sandboxMode,
        config.sandboxSettings,
        options.format,
        options.session,
      );
      return;
    }

    const initialMessage = message.length > 0 ? message.join(" ") : undefined;
    config.sandboxMode = await resolveWorkspaceTrustSandboxMode(config.sandboxMode, options);
    await promptProjectMcpApproval();
    logger.debug({ event: "cli_mode", mode: "interactive", sandboxMode: config.sandboxMode });
    await startInteractive(
      config.apiKey,
      config.baseURL,
      config.model,
      config.maxToolRounds,
      config.sandboxMode,
      config.sandboxSettings,
      options.session ?? (loadResumeLatest() ? "latest" : undefined),
      initialMessage,
    );
  });

program
  .command("telegram-bridge")
  .description("Start the Telegram remote-control bridge without opening the TUI")
  .option("-k, --api-key <key>", "API key for the selected provider")
  .option("-u, --base-url <url>", "API base URL")
  .option("-m, --model <model>", "Model to use")
  .option("-d, --directory <dir>", "Working directory", process.cwd())
  .option("-P, --provider <id>", "AI provider: openrouter, anthropic, openai, google, deepseek, qwen, mimo")
  .option("--sandbox", "Run agent shell commands inside a Shuru sandbox")
  .option("--no-sandbox", "Run agent shell commands directly on the host")
  .option("--max-tool-rounds <n>", "Max tool execution rounds", "400")
  .option("--log-file <path>", "Bridge log file", "telegram-remote-bridge.log")
  .action(async (options) => {
    changeDirectoryOrExit(options.directory);
    const config = resolveConfig(options);

    process.off("SIGTERM", exitCleanlyOnSigterm);
    try {
      await runTelegramHeadlessBridge({
        apiKey: requireApiKey(config.apiKey),
        baseURL: config.baseURL,
        model: config.model,
        maxToolRounds: config.maxToolRounds,
        sandboxMode: config.sandboxMode,
        sandboxSettings: config.sandboxSettings,
        logFile: options.logFile,
      });
    } catch (err) {
      // Setup problems (no bot token, no API key) are one line, not a stack trace.
      console.error(err instanceof Error ? err.message : String(err));
      if (!getTelegramBotToken()) {
        console.error(
          "Add one with /remote-control in `cortex`, or set TELEGRAM_BOT_TOKEN (create a bot with @BotFather).",
        );
      }
      process.exit(1);
    } finally {
      process.on("SIGTERM", exitCleanlyOnSigterm);
    }
  });

program
  .command("slack-bridge")
  .description("Start the Slack remote-control bridge without opening the TUI")
  .option("-k, --api-key <key>", "API key for the selected provider")
  .option("-u, --base-url <url>", "API base URL")
  .option("-m, --model <model>", "Model to use")
  .option("-d, --directory <dir>", "Working directory", process.cwd())
  .option("-P, --provider <id>", "AI provider: openrouter, anthropic, openai, google, deepseek, qwen, mimo")
  .option("--sandbox", "Run agent shell commands inside a Shuru sandbox")
  .option("--no-sandbox", "Run agent shell commands directly on the host")
  .option("--max-tool-rounds <n>", "Max tool execution rounds", "400")
  .option("--log-file <path>", "Bridge log file", "slack-remote-bridge.log")
  .action(async (options) => {
    changeDirectoryOrExit(options.directory);
    const config = resolveConfig(options);

    process.off("SIGTERM", exitCleanlyOnSigterm);
    try {
      await runSlackHeadlessBridge({
        apiKey: requireApiKey(config.apiKey),
        baseURL: config.baseURL,
        model: config.model,
        maxToolRounds: config.maxToolRounds,
        sandboxMode: config.sandboxMode,
        sandboxSettings: config.sandboxSettings,
        logFile: options.logFile,
      });
    } catch (err) {
      // Setup problems (missing tokens, no API key) are one line, not a stack trace.
      console.error(err instanceof Error ? err.message : String(err));
      if (!getSlackBotToken() || !getSlackAppToken()) {
        console.error(
          "Add both tokens in `cortex` with /slack, or set SLACK_BOT_TOKEN (xoxb-) and SLACK_APP_TOKEN (xapp-).",
        );
      }
      process.exit(1);
    } finally {
      process.on("SIGTERM", exitCleanlyOnSigterm);
    }
  });

program
  .command("models")
  .description("List available models")
  .option("-P, --provider <id>", "AI provider: openrouter, anthropic, openai, google, deepseek, qwen, mimo")
  .action(async (options: CliOptions) => {
    applyProviderOption(options);
    await Promise.all([
      refreshCatalog({ clientVersion: packageJson.version }),
      refreshDynamicProviders(getServerUrl(), { clientVersion: packageJson.version }),
    ]);
    const providerId = getProviderId();
    const source = getCatalogSource();
    const from =
      source === "server" || source === "cache"
        ? "Cortex catalog"
        : source === "desktop-cache"
          ? "Cortex Desktop's cached catalog"
          : "built-in list (Cortex server not reachable yet)";
    console.log(`\nAvailable Models (${PROVIDER_REGISTRY[providerId].label}, ${from}):\n`);
    for (const m of modelsForProvider(providerId)) {
      const tags = [
        m.reasoning ? "reasoning" : "non-reasoning",
        m.multiAgent ? "multi-agent" : null,
        m.responsesOnly ? "responses-only" : null,
      ].filter(Boolean);
      const suffix = tags.length > 0 ? ` (${tags.join(", ")})` : "";
      console.log(`  \x1b[36m${m.id}\x1b[0m — ${m.name}${suffix}`);
      const price = m.inputPrice > 0 || m.outputPrice > 0 ? ` | $${m.inputPrice}/$${m.outputPrice} per 1M tokens` : "";
      console.log(`    ${m.description} | ${formatContext(m.contextWindow)} context${price}`);
      if ((m.aliases?.length ?? 0) > 0) {
        console.log(`    aliases: ${(m.aliases ?? []).join(", ")}`);
      }
    }
    console.log();
  });

program.command("update").description("Update cortex to the latest release").action(runUpdateAndExit);

async function runUpdateAndExit(): Promise<never> {
  const progress = createUpdateProgressReporter();
  if (!progress) console.log("Checking for a newer Cortex CLI...");
  let result: Awaited<ReturnType<typeof runSelfUpdate>>;
  try {
    result = await runSelfUpdate(packageJson.version, undefined, progress?.onProgress);
  } finally {
    progress?.finish();
  }
  console.log(result.message);
  process.exit(result.success ? 0 : 1);
}

/** Ask on the terminal; `hidden` keeps the answer off the screen (passwords). */
function promptLine(question: string, hidden = false): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
      out._writeToOutput = (s: string) => {
        if (s.startsWith(question) || s === "\r\n" || s === "\n") out.output.write(s);
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write("\n");
      resolve(answer.trim());
    });
  });
}

program
  .command("login")
  .description("Sign in to your Cortex account (shared with Cortex Desktop; enables Telegram voice notes)")
  .option("--password", "Sign in with email and password instead of the browser")
  .action(async (options) => {
    try {
      let result: LoginResult;
      if (options.password) {
        const email = await promptLine("Email: ");
        const password = await promptLine("Password: ", true);
        result = await loginWithPassword(email, password);
      } else {
        // A terminal that understands OSC 8 gets a clickable link; anything
        // else just shows the URL, which is still copyable.
        result = await loginWithBrowser(undefined, { clickable: Boolean(process.stdout.isTTY) });
      }
      console.log(result.status === "already-signed-in" ? "Already signed in." : "Signed in.");
      for (const line of describeAccount(result.user)) console.log(line);
      process.exit(0);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  });

program
  .command("logout")
  .description("Sign out of your Cortex account on this computer (Cortex Desktop too)")
  .action(async () => {
    const was = await logout();
    console.log(was ? "Signed out. Cortex Desktop on this computer is signed out too." : "Not signed in.");
    process.exit(0);
  });

program
  .command("account")
  .description("Show your Cortex account, plan and voice languages")
  .action(async () => {
    if (!loadSession()) {
      console.log("Not signed in to a Cortex account. Run `cortex login`.");
      process.exit(1);
    }
    try {
      for (const line of describeAccount(await getMe())) console.log(line);
      process.exit(0);
    } catch (err) {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    }
  });

program
  .command("uninstall")
  .description("Remove a script-installed cortex binary and optional data")
  .option("--dry-run", "Show what would be removed without removing it")
  .option("--force", "Skip the confirmation prompt")
  .option("--keep-config", "Keep ~/.cortex/cli config files")
  .option("--keep-data", "Keep ~/.cortex/cli data files")
  .action(async (options) => {
    const result = await runScriptManagedUninstall({
      dryRun: options.dryRun === true,
      force: options.force === true,
      keepConfig: options.keepConfig === true,
      keepData: options.keepData === true,
    });
    console.log(result.output);
    process.exit(result.success ? 0 : 1);
  });

program
  .command("daemon")
  .description("Start the schedule daemon to run scheduled tasks")
  .option("--background", "Detach and run in the background")
  .action(async (options) => {
    if (options.background) {
      const result = await startScheduleDaemon(process.cwd());
      console.log(
        result.alreadyRunning
          ? `Schedule daemon already running (pid: ${result.status.pid ?? "unknown"}).`
          : `Schedule daemon started in the background (pid: ${result.pid ?? "unknown"}).`,
      );
      return;
    }

    process.off("SIGTERM", exitCleanlyOnSigterm);
    const { SchedulerDaemon } = await import("./daemon/scheduler");
    const daemon = new SchedulerDaemon();
    await daemon.start();
  });

// Root-level options (like --provider) are parsed onto the program itself,
// not onto subcommands, so apply them before any action runs.
program.hook("preAction", (thisCommand) => {
  applyProviderOption(thisCommand.opts() as CliOptions);
});

program.parse();

function formatContext(tokens: number): string {
  if (tokens >= 1_000_000) return `${tokens / 1_000_000}M`;
  return `${tokens / 1_000}K`;
}
