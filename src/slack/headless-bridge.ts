import * as fs from "node:fs";
import * as path from "node:path";
import process from "node:process";
import { Agent } from "../agent/agent";
import { createTurnCoordinator } from "../telegram/turn-coordinator";
import {
  getApiKey,
  getBaseURL,
  getCurrentModel,
  getCurrentSandboxMode,
  getCurrentSandboxSettings,
  getSlackAppToken,
  getSlackBotToken,
  loadUserSettings,
  type SandboxMode,
  type SandboxSettings,
  saveUserSettings,
} from "../utils/settings";
import { SlackApi } from "./api";
import { createSlackBridge, type SlackBridgeStatus } from "./bridge";
import { createPairingCode, currentPairingCode, describePairingCode } from "./pairing";
import {
  resolveSlackHeadlessBridgePaths,
  type SlackHeadlessBridgePathOptions,
  type SlackHeadlessBridgePaths,
} from "./paths";

/**
 * `cortex slack-bridge`: the Slack channel without the TUI.
 *
 * Same shape as `cortex telegram-bridge`: one long-running process, one agent
 * per paired Slack user, a log file, and a pairing code printed on first run.
 */

export interface SlackHeadlessBridgeOptions {
  apiKey?: string;
  baseURL?: string;
  model?: string;
  sandboxMode?: SandboxMode;
  sandboxSettings?: SandboxSettings;
  maxToolRounds?: number;
  logFile?: string;
}

interface SlackHeadlessStartupConfig {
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

function buildSlackAgentFactory(startupConfig: SlackHeadlessStartupConfig): (userId: string) => Agent {
  const agents = new Map<string, Agent>();

  return (userId: string) => {
    const existing = agents.get(userId);
    if (existing) return existing;

    const settings = loadUserSettings();
    const sessionId = settings.slack?.sessionsByUserId?.[userId];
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
        slack: {
          ...settings.slack,
          sessionsByUserId: {
            ...settings.slack?.sessionsByUserId,
            [userId]: nextSessionId,
          },
        },
      });
    }

    agents.set(userId, agent);
    return agent;
  };
}

export async function runSlackHeadlessBridge(options: SlackHeadlessBridgeOptions = {}): Promise<void> {
  const botToken = getSlackBotToken();
  const appToken = getSlackAppToken();
  if (!botToken || !appToken) {
    throw new Error(
      "Missing Slack tokens. Add a bot token (xoxb-) and an app token (xapp-) in /slack, " +
        "or set SLACK_BOT_TOKEN and SLACK_APP_TOKEN.",
    );
  }

  const apiKey = options.apiKey ?? getApiKey();
  if (!apiKey) throw new Error("Missing API key.");

  const startupConfig: SlackHeadlessStartupConfig = {
    apiKey,
    baseURL: options.baseURL ?? getBaseURL(),
    model: options.model ?? getCurrentModel(),
    sandboxMode: options.sandboxMode ?? getCurrentSandboxMode(),
    sandboxSettings: options.sandboxSettings ?? getCurrentSandboxSettings(),
    maxToolRounds: options.maxToolRounds ?? 400,
  };
  const pathOptions: SlackHeadlessBridgePathOptions = { logFile: options.logFile };
  const paths: SlackHeadlessBridgePaths = resolveSlackHeadlessBridgePaths(process.cwd(), pathOptions);

  const api = new SlackApi({ botToken, appToken });
  const auth = await api.authTest();
  if (!auth.ok) {
    throw new Error(
      `Slack rejected the tokens (${auth.error ?? "auth failed"}). Bot tokens start with xoxb-, app tokens with xapp-.`,
    );
  }

  const coordinator = createTurnCoordinator();
  const getSlackAgent = buildSlackAgentFactory(startupConfig);
  let lastStatus: SlackBridgeStatus = { state: "stopped" };

  const bridge = createSlackBridge({
    botToken,
    appToken,
    api,
    getApprovedUserIds: () => loadUserSettings().slack?.approvedUserIds ?? [],
    getDmChannel: (userId) => loadUserSettings().slack?.dmByUserId?.[userId],
    coordinator,
    getSlackAgent,
    onUserMessage: (event) => appendLog(paths.logFile, `user ${event.userId}: ${truncate(event.content)}`),
    onAssistantMessage: (event) => {
      if (event.done) appendLog(paths.logFile, `assistant ${event.userId}: ${truncate(event.content)}`);
    },
    onToolCalls: (event) => {
      const names = event.toolCalls.map((toolCall) => toolCall.function.name).join(", ");
      appendLog(paths.logFile, `tools ${event.userId}: ${names}`);
    },
    onToolResult: (event) => appendLog(paths.logFile, `tool_result ${event.userId}: ${event.toolCall.function.name}`),
    onError: (message) => appendLog(paths.logFile, `bridge_error: ${message}`),
    onStatus: (status) => {
      lastStatus = status;
      appendLog(paths.logFile, `status: ${status.state}${status.lastError ? ` (${status.lastError})` : ""}`);
    },
  });

  let bridgeStarted = false;
  let stopping = false;
  let resolveShutdown: (() => void) | undefined;
  const shutdownComplete = new Promise<void>((resolve) => {
    resolveShutdown = resolve;
  });

  const stop = async (signal: string): Promise<void> => {
    if (stopping) return;
    stopping = true;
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

  const onSigInt = () => void stop("SIGINT");
  const onSigTerm = () => void stop("SIGTERM");
  process.on("SIGINT", onSigInt);
  process.on("SIGTERM", onSigTerm);

  try {
    appendLog(paths.logFile, `bot_ready user=@${auth.userName ?? "unknown"} team=${auth.team ?? "unknown"}`);
    appendLog(paths.logFile, `approved_users=${(loadUserSettings().slack?.approvedUserIds ?? []).length}`);
    appendLog(paths.logFile, "slack_bridge_starting");
    bridge.start();
    bridgeStarted = true;
    appendLog(paths.logFile, "slack_bridge_started");

    if ((loadUserSettings().slack?.approvedUserIds ?? []).length === 0) {
      const pairing = currentPairingCode() ?? createPairingCode();
      const line = `Pair your Slack account: send "pair ${pairing.code}" in a DM to the app. ${describePairingCode(pairing)}`;
      console.log(line);
      appendLog(paths.logFile, `pairing_code_shown expires=${new Date(pairing.expiresAt).toISOString()}`);
    } else {
      console.log(
        `Slack bridge running as @${auth.userName ?? "Cortex"}${auth.team ? ` in ${auth.team}` : ""}. ` +
          `Paired users: ${(loadUserSettings().slack?.approvedUserIds ?? []).length}.`,
      );
    }

    if (lastStatus.state === "locked") {
      console.log(lastStatus.lastError ?? "Slack needs an active Cortex plan.");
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
