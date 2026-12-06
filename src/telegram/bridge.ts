import { Bot } from "grammy";
import { checkAccess } from "../account/subscription";
import type { Agent } from "../agent/agent";
import type { ToolCall, ToolResult } from "../types/index";
import { loadUserSettings, resolveTelegramStreamSettings, telegramPromptsAllowed } from "../utils/settings";
import { acquireRemoteLock, ownsRemoteLock, releaseRemoteLock } from "../utils/shared-state";
import { getTelegramAudioSource, transcribeTelegramAudioMessage } from "./audio-input";
import { splitTelegramMessage, TELEGRAM_MAX_MESSAGE } from "./limits";
import { looksLikePairingCode, redeemPairingCode } from "./pairing";
import { runTelegramPartialReply } from "./preview-stream";
import { sendFileToTelegram } from "./send-file";
import type { TurnCoordinator } from "./turn-coordinator";
import { startTypingRefresh } from "./typing-refresh";

export { splitTelegramMessage, TELEGRAM_MAX_MESSAGE } from "./limits";

export interface TelegramBridgeOptions {
  token: string;
  getApprovedUserIds: () => number[];
  coordinator: TurnCoordinator;
  getTelegramAgent: (userId: number) => Agent;
  onUserMessage?: (event: { turnKey: string; userId: number; content: string }) => void;
  onAssistantMessage?: (event: { turnKey: string; userId: number; content: string; done: boolean }) => void;
  onToolCalls?: (event: { turnKey: string; userId: number; toolCalls: ToolCall[] }) => void;
  onToolResult?: (event: { turnKey: string; userId: number; toolCall: ToolCall; toolResult: ToolResult }) => void;
  onError?: (message: string) => void;
  /** A phone redeemed the pairing code. */
  onPaired?: (userId: number) => void;
  /** Polling started, stopped, or failed (conflict, bad token). */
  onStatus?: (status: TelegramBridgeStatus) => void;
}

export type TelegramBridgeState =
  | "starting"
  | "running"
  | "conflict"
  | "bad-token"
  | "locked"
  | "owned-elsewhere"
  | "stopped";

export interface TelegramBridgeStatus {
  state: TelegramBridgeState;
  botUsername?: string;
  lastError?: string;
}

export interface TelegramBridgeHandle {
  start: () => void;
  stop: () => Promise<void>;
  sendDm: (userId: number, text: string) => Promise<void>;
  /** Send to every paired chat; failures for one chat do not stop the others. */
  notify: (text: string) => Promise<void>;
  getStatus: () => TelegramBridgeStatus;
}

export const CONFLICT_MESSAGE =
  "Another program is using this Telegram bot right now, most likely Cortex Desktop's Telegram. " +
  "Telegram sends each message to only one of them. Turn it off there (Telegram → Disconnect → Unpair, or close Desktop), " +
  "or give the CLI its own bot from @BotFather.";
export const BAD_TOKEN_MESSAGE = "Telegram rejected the bot token. Paste a new one in /telegram → Change token.";

/** What a polling error means, so the user gets a reason instead of raw API text. */
export function classifyTelegramError(err: unknown): { state: TelegramBridgeState; message: string } {
  const text = err instanceof Error ? err.message : String(err);
  const code = (err as { error_code?: number })?.error_code;
  if (code === 409 || /409|terminated by other getUpdates|Conflict/i.test(text)) {
    return { state: "conflict", message: CONFLICT_MESSAGE };
  }
  if (code === 401 || code === 404 || /401|Unauthorized|Not Found/i.test(text)) {
    return { state: "bad-token", message: BAD_TOKEN_MESSAGE };
  }
  return { state: "stopped", message: `Telegram stopped: ${text}` };
}

export const PAIR_HINT = "Open Cortex CLI, type /telegram, choose Show pairing code, then send /pair CODE here.";

export function createTelegramBridge(opts: TelegramBridgeOptions): TelegramBridgeHandle {
  const bot = new Bot(opts.token);
  let running = false;
  let ownershipTimer: ReturnType<typeof setInterval> | null = null;
  const status: TelegramBridgeStatus = { state: "stopped" };

  const buildTurnKey = (ctx: { chat: { id: number }; message: { message_id: number } }) =>
    `telegram:${ctx.chat.id}:${ctx.message.message_id}`;

  const ensureApprovedUser = async (ctx: { from?: { id?: number }; reply: (text: string) => Promise<unknown> }) => {
    const userId = ctx.from?.id;
    if (userId === undefined) return null;

    const approved = opts.getApprovedUserIds();
    if (!approved.includes(userId)) {
      await ctx.reply(`Not paired yet. ${PAIR_HINT}`);
      return null;
    }

    return userId;
  };

  const replyTurnError = async (
    ctx: { reply: (text: string) => Promise<unknown>; chat: { id: number }; message: { message_id: number } },
    userId: number,
    message: string,
  ) => {
    const clipped = message.slice(0, TELEGRAM_MAX_MESSAGE);
    opts.onAssistantMessage?.({
      turnKey: buildTurnKey(ctx),
      userId,
      content: `Error: ${clipped}`,
      done: true,
    });
    try {
      await ctx.reply(`Error: ${clipped}`);
    } catch {
      /* user blocked bot or chat forbids messages */
    }
  };

  const runAgentTurn = async (
    ctx: {
      chat: { id: number };
      from?: { id?: number };
      message: { message_id: number; message_thread_id?: number };
      reply: (text: string) => Promise<unknown>;
    },
    userId: number,
    userContent: string,
    promptText: string,
  ) => {
    const agent = opts.getTelegramAgent(userId);
    await opts.coordinator.run(async () => {
      agent.setSendTelegramFile((filePath) =>
        sendFileToTelegram(
          { api: bot.api, chatId: ctx.chat.id, messageThreadId: ctx.message.message_thread_id },
          filePath,
        ),
      );
      try {
        const turnKey = buildTurnKey(ctx);
        opts.onUserMessage?.({ turnKey, userId, content: userContent });
        const stream = resolveTelegramStreamSettings(loadUserSettings().telegram);

        if (stream.streaming === "off") {
          const stopTyping = startTypingRefresh(
            bot.api,
            ctx.chat.id,
            ctx.message.message_thread_id,
            stream.typingIndicator,
          );
          let acc = "";
          try {
            for await (const chunk of agent.processMessage(promptText)) {
              switch (chunk.type) {
                case "content":
                  if (chunk.content) {
                    acc += chunk.content;
                    opts.onAssistantMessage?.({ turnKey, userId, content: acc, done: false });
                  }
                  break;
                case "tool_calls":
                  if (chunk.toolCalls) {
                    opts.onToolCalls?.({ turnKey, userId, toolCalls: chunk.toolCalls });
                  }
                  break;
                case "tool_result":
                  if (chunk.toolCall && chunk.toolResult) {
                    opts.onToolResult?.({
                      turnKey,
                      userId,
                      toolCall: chunk.toolCall,
                      toolResult: chunk.toolResult,
                    });
                  }
                  break;
              }
            }
          } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            await replyTurnError(ctx, userId, msg);
            return;
          } finally {
            stopTyping();
          }
          const trimmed = acc.trim() || "(no text output)";
          opts.onAssistantMessage?.({ turnKey, userId, content: trimmed, done: true });
          const parts = splitTelegramMessage(trimmed);
          for (const part of parts) {
            await ctx.reply(part);
          }
          return;
        }

        await runTelegramPartialReply(bot.api, {
          chatId: ctx.chat.id,
          messageThreadId: ctx.message.message_thread_id,
          typingIndicator: stream.typingIndicator,
          stream: agent.processMessage(promptText),
          onAssistantMessage: (event) => {
            opts.onAssistantMessage?.({
              turnKey,
              userId,
              content: event.content,
              done: event.done,
            });
          },
          onToolCalls: (toolCalls) => {
            opts.onToolCalls?.({ turnKey, userId, toolCalls });
          },
          onToolResult: (event) => {
            opts.onToolResult?.({
              turnKey,
              userId,
              toolCall: event.toolCall,
              toolResult: event.toolResult,
            });
          },
        });
      } catch (err: unknown) {
        const msg = err instanceof Error ? err.message : String(err);
        await replyTurnError(ctx, userId, msg);
      } finally {
        agent.setSendTelegramFile(null);
      }
    });
  };

  const handleAudioMessage = async (ctx: {
    chat: { id: number };
    from?: { id?: number };
    message: {
      message_id: number;
      message_thread_id?: number;
      voice?: { file_id: string; mime_type?: string };
      audio?: { file_id: string; file_name?: string; mime_type?: string };
    };
    reply: (text: string) => Promise<unknown>;
  }) => {
    const userId = await ensureApprovedUser(ctx);
    if (userId === null) return;

    const source = getTelegramAudioSource(ctx.message);
    if (!source) return;

    try {
      await bot.api.sendChatAction(ctx.chat.id, "typing");
      const transcription = await transcribeTelegramAudioMessage({
        api: bot.api,
        token: opts.token,
        source,
        telegramSettings: loadUserSettings().telegram,
      });
      await runAgentTurn(ctx, userId, transcription.userContent, transcription.promptText);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : String(err);
      await replyTurnError(ctx, userId, `Audio transcription failed: ${msg}`);
    }
  };

  const pair = async (ctx: { from?: { id?: number }; reply: (text: string) => Promise<unknown> }, code: string) => {
    const userId = ctx.from?.id;
    if (userId === undefined) return;
    const result = redeemPairingCode(code, userId);
    if (!result.ok) {
      await ctx.reply(result.error);
      return;
    }
    opts.onPaired?.(userId);
    await ctx.reply("Paired with Cortex CLI. Send a message here to run it as a prompt.");
  };

  bot.command("start", async (ctx) => {
    await ctx.reply(`Cortex CLI on Telegram. ${PAIR_HINT}`);
  });

  // Desktop's direction: the code is shown in Cortex CLI and sent from here.
  bot.command("pair", async (ctx) => {
    const code = String(ctx.match ?? "").trim();
    if (!code) {
      await ctx.reply(PAIR_HINT);
      return;
    }
    await pair(ctx, code);
  });

  bot.on("message:text", async (ctx) => {
    const text = ctx.message.text;
    if (text.startsWith("/")) return;

    // A bare code from a not-yet-paired chat is a pairing attempt.
    const fromId = ctx.from?.id;
    if (fromId !== undefined && !opts.getApprovedUserIds().includes(fromId) && looksLikePairingCode(text)) {
      await pair(ctx, text);
      return;
    }

    const userId = await ensureApprovedUser(ctx);
    if (userId === null) return;

    if (!telegramPromptsAllowed(loadUserSettings().telegram)) {
      await ctx.reply("Prompts from Telegram are off in Cortex CLI. Turn on Allow prompts in /telegram.");
      return;
    }

    // The plan can lapse while the bridge runs (the answer is cached for a few minutes).
    const access = await checkAccess("Telegram");
    if (!access.ok) {
      await ctx.reply(access.message);
      return;
    }

    await runAgentTurn(ctx, userId, text, text);
  });

  bot.on("message:voice", async (ctx) => {
    await handleAudioMessage(ctx);
  });

  bot.on("message:audio", async (ctx) => {
    await handleAudioMessage(ctx);
  });

  bot.catch((err) => {
    opts.onError?.(err instanceof Error ? err.message : String(err));
  });

  const startPolling = () => {
    void Promise.resolve(
      bot.start({
        allowed_updates: ["message"],
        drop_pending_updates: true,
        onStart: (me) => {
          status.state = "running";
          status.botUsername = me.username;
          opts.onStatus?.({ ...status });
        },
      }),
    ).catch((err: unknown) => {
      running = false;
      const { state, message } = classifyTelegramError(err);
      status.state = state;
      status.lastError = message;
      opts.onStatus?.({ ...status });
      opts.onError?.(message);
    });
  };

  const stopBridge = async (): Promise<void> => {
    if (ownershipTimer) {
      clearInterval(ownershipTimer);
      ownershipTimer = null;
    }
    if (!running) {
      releaseRemoteLock("telegram", "cli");
      return;
    }
    try {
      await bot.stop();
    } catch {
      /* already stopped */
    }
    running = false;
    releaseRemoteLock("telegram", "cli");
    status.state = "stopped";
    opts.onStatus?.({ ...status });
  };

  return {
    start() {
      if (running) return;
      running = true;
      status.state = "starting";
      status.lastError = undefined;
      // Telegram is a Cortex plan service, as in Desktop: check before polling.
      void checkAccess("Telegram").then((access) => {
        if (!access.ok) {
          running = false;
          status.state = "locked";
          status.lastError = access.message;
          opts.onStatus?.({ ...status });
          opts.onError?.(access.message);
          return;
        }
        // Shared state v1: only one process may poll this bot. Telegram's
        // getUpdates is per bot, so a second poller steals the first one's
        // updates without an error; the lock makes that explicit.
        const owner = acquireRemoteLock("telegram", "cli");
        if (!owner.ok) {
          running = false;
          status.state = "owned-elsewhere";
          status.lastError =
            owner.holder.app === "desktop"
              ? `Telegram is handled by Cortex Desktop (pid ${owner.holder.pid}). Take over in /telegram, or close Desktop.`
              : `Telegram is handled by another Cortex client (pid ${owner.holder.pid}).`;
          opts.onStatus?.({ ...status });
          return;
        }
        startPolling();
        ownershipTimer = setInterval(() => {
          if (running && !ownsRemoteLock("telegram", "cli")) {
            status.lastError = "Another Cortex client took over Telegram.";
            void stopBridge();
          }
        }, 15_000);
      });
    },

    async stop() {
      await stopBridge();
    },

    async notify(text: string) {
      for (const userId of opts.getApprovedUserIds()) {
        try {
          for (const part of splitTelegramMessage(text)) await bot.api.sendMessage(userId, part);
        } catch {
          // A chat that blocked the bot should not stop the others.
        }
      }
    },

    getStatus() {
      return { ...status };
    },

    async sendDm(userId: number, text: string) {
      for (const part of splitTelegramMessage(text)) {
        await bot.api.sendMessage(userId, part);
      }
    },
  };
}
