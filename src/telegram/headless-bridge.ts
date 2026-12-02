import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";
import { Agent } from "../agent/agent";
import {
  getApiKey,
  getBaseURL,
  getCurrentModel,
  getCurrentSandboxMode,
  getCurrentSandboxSettings,
  getTelegramBotToken,
  loadUserSettings,
  type SandboxMode,
  type SandboxSettings,
  saveUserSettings,
} from "../utils/settings";
import { createTelegramBridge } from "./bridge";
import {
  resolveTelegramHeadlessBridgePaths,
  type TelegramHeadlessBridgePathOptions,
  type TelegramHeadlessBridgePaths,
} from "./headless-bridge-paths";
import { createPairingCode, currentPairingCode, describePairingCode } from "./pairing";
import { createTurnCoordinator } from "./turn-coordinator";

export interface TelegramHeadlessBridgeOptions {
  apiKey?: string;
  baseURL?: string;
  model?: string;
  sandboxMode?: SandboxMode;
  sandboxSettings?: SandboxSettings;
  maxToolRounds?: number;
  logFile?: string;
}

interface TelegramHeadlessStartupConfig {
  apiKey: string;
  baseURL: string;
  model: string;
  sandboxMode: SandboxMode;
  sandboxSettings: SandboxSettings;
  maxToolRounds: number;
}

function ensureParentDir(filePath: string): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function appendLog(logFile: string, message: string): void {
  ensureParentDir(logFile);
  fs.appendFileSync(logFile, `[${new Date().toISOString()}] ${message}\n`);
}

function truncate(text: string, limit = 160): string {
  return text.length <= limit ? text : `${text.slice(0, limit - 3)}...`;
}

function buildTelegramAgentFactory(startupConfig: TelegramHeadlessStartupConfig): (userId: number) => Agent {
  const agents = new Map<number, Agent>();

  return (userId: number) => {
    const existing = agents.get(userId);
    if (existing) {
      return existing;
    }

    const settings = loadUserSettings();
    const sessionId = settings.telegram?.sessionsByUserId?.[String(userId)];
    const agent = new Agent(
      startupConfig.apiKey,
      startupConfig.baseURL,
      startupConfig.model,
      startupConfig.maxToolRounds,
      { session: sessionId, sandboxMode: startupConfig.sandboxMode, sandboxSettings: startupConfig.sandboxSettings },
    );

    const nextSessionId = agent.getSessionId();
    if (!sessionId && nextSessionId) {
      saveUserSettings({
        telegram: {
          ...settings.telegram,
          sessionsByUserId: {
            ...settings.telegram?.sessionsByUserId,
            [String(userId)]: nextSessionId,
          },
        },
      });
    }

    agents.set(userId, agent);
    return agent;
  };
}

async function fetchBotIdentity(token: string, signal?: AbortSignal): Promise<{ username?: string; id: number }> {
  const response = await fetch(`https://api.telegram.org/bot${token}/getMe`, { signal });
  const data = (await response.json()) as {
    ok?: boolean;
    description?: string;
    result?: { username?: string; id: number };
  };
  if (!data.ok || !data.result) {
    throw new Error(data.description || "Telegram getMe failed");
  }
  return data.result;
}

export async function runTelegramHeadlessBridge(options: TelegramHeadlessBridgeOptions = {}): Promise<void> {
  const token = getTelegramBotToken();
  if (!token) {
    throw new Error("Missing Telegram bot token in user settings or TELEGRAM_BOT_TOKEN.");
  }

  const apiKey = options.apiKey ?? getApiKey();
  if (!apiKey) {
    throw new Error("Missing API key.");
  }

  const startupConfig: TelegramHeadlessStartupConfig = {
    apiKey,
    baseURL: options.baseURL ?? getBaseURL(),
    model: options.model ?? getCurrentModel(),
    sandboxMode: options.sandboxMode ?? getCurrentSandboxMode(),
    sandboxSettings: options.sandboxSettings ?? getCurrentSandboxSettings(),
    maxToolRounds: options.maxToolRounds ?? 400,
  };
  const pathOptions: TelegramHeadlessBridgePathOptions = {
    logFile: options.logFile,
  };
  const paths: TelegramHeadlessBridgePaths = resolveTelegramHeadlessBridgePaths(process.cwd(), pathOptions);

  const coordinator = createTurnCoordinator();
  const getTelegramAgent = buildTelegramAgentFactory(startupConfig);
  const bridge = createTelegramBridge({
    token,
    getApprovedUserIds: () => loadUserSettings().telegram?.approvedUserIds ?? [],
    coordinator,
    getTelegramAgent,
    onUserMessage: (event) => {
      appendLog(paths.logFile, `user ${event.userId}: ${truncate(event.content)}`);
    },
    onAssistantMessage: (event) => {
      if (event.done) {
        appendLog(paths.logFile, `assistant ${event.userId}: ${truncate(event.content)}`);
      }
    },
    onToolCalls: (event) => {
      const names = event.toolCalls.map((toolCall) => toolCall.function.name).join(", ");
      appendLog(paths.logFile, `tools ${event.userId}: ${names}`);
    },
    onToolResult: (event) => {
      appendLog(paths.logFile, `tool_result ${event.userId}: ${event.toolCall.function.name}`);
    },
    onError: (message) => {
      appendLog(paths.logFile, `bridge_error: ${message}`);
    },
  });

  let bridgeStarted = false;
  let stopping = false;
  let resolveShutdown: (() => void) | undefined;
  const shutdownComplete = new Promise<void>((resolve) => {
    resolveShutdown = resolve;
  });
  const startupAbortController = new AbortController();

  const stop = async (signal: string) => {
    if (stopping) {
      return;
    }

    stopping = true;
    startupAbortController.abort();
    process.off("SIGINT", onSigInt);
    process.off("SIGTERM", onSigTerm);
    appendLog(paths.logFile, `shutdown: ${signal}`);
    if (bridgeStarted) {
      await bridge.stop().catch((error: unknown) => {
        appendLog(paths.logFile, `shutdown_error: ${error instanceof Error ? error.message : String(error)}`);
      });
    }
    resolveShutdown?.();
  };

  const onSigInt = () => {
    void stop("SIGINT");
  };
  const onSigTerm = () => {
    void stop("SIGTERM");
  };

  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  try {
    const bot = await fetchBotIdentity(token, startupAbortController.signal);
    if (stopping) {
      await shutdownComplete;
      return;
    }

    appendLog(paths.logFile, `bot_ready username=@${bot.username ?? "unknown"} id=${bot.id}`);
    appendLog(paths.logFile, `approved_users=${(loadUserSettings().telegram?.approvedUserIds ?? []).length}`);
    appendLog(paths.logFile, "telegram_bridge_starting");
    bridge.start();
    bridgeStarted = true;
    appendLog(paths.logFile, "telegram_bridge_started");

    // Pairing, as in Desktop: show a code here, the phone sends /pair CODE.
    if ((loadUserSettings().telegram?.approvedUserIds ?? []).length === 0) {
      const pairing = currentPairingCode() ?? createPairingCode();
      const line = `Pair your phone: send /pair ${pairing.code} to @${bot.username ?? "your bot"}. ${describePairingCode(pairing)}`;
      console.log(line);
      appendLog(paths.logFile, `pairing_code_shown expires=${new Date(pairing.expiresAt).toISOString()}`);
    } else {
      console.log(
        `Telegram bridge running as @${bot.username ?? "bot"}. Paired chats: ${(loadUserSettings().telegram?.approvedUserIds ?? []).length}.`,
      );
    }

    await shutdownComplete;
  } catch (error) {
    if (!stopping) {
      process.off("SIGINT", onSigInt);
      process.off("SIGTERM", onSigTerm);
      if (bridgeStarted) {
        await bridge.stop().catch((stopError: unknown) => {
          appendLog(
            paths.logFile,
            `shutdown_error: ${stopError instanceof Error ? stopError.message : String(stopError)}`,
          );
        });
      }
      throw error;
    }

    await shutdownComplete;
  }
}
