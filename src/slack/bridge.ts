import { checkAccess } from "../account/subscription";
import type { Agent } from "../agent/agent";
import type { TurnCoordinator } from "../telegram/turn-coordinator";
import type { ToolCall, ToolResult } from "../types/index";
import { loadUserSettings, resolveSlackStreamSettings, slackPromptsAllowed } from "../utils/settings";
import { acquireRemoteLock, ownsRemoteLock, releaseRemoteLock } from "../utils/shared-state";
import { SlackApi } from "./api";
import { getSlackAudioSource, transcribeSlackAudioMessage } from "./audio-input";
import { fromSlackText, normalizeSlackCommand, toSlackMrkdwn } from "./format";
import { splitSlackMessage } from "./limits";
import { looksLikePairingCode, redeemPairingCode, rememberDmChannel } from "./pairing";
import { runSlackPartialReply } from "./preview";
import { sendFileToSlack } from "./send-file";
import { type SlackMessageEvent, SlackSocketMode, type SocketFactory, type SocketState } from "./socket-mode";

/**
 * The Slack remote channel: the same contract as the Telegram bridge.
 *
 *   inbound  a DM from a paired user runs a turn in this process
 *   outbound the turn's answer is posted (and live-edited) back in that DM
 *   reports  runs started in the terminal are announced to every paired DM
 *
 * Slack differs from Telegram in the transport only: Socket Mode is an
 * outgoing WebSocket and the Web API is HTTPS, so there is no polling, no
 * public URL, no inbound port, and no server. Every inbound gate Desktop's
 * SlackMonitor inherits from its Telegram base is reproduced here.
 */

export interface SlackBridgeOptions {
  botToken: string;
  appToken: string;
  getApprovedUserIds: () => string[];
  getDmChannel: (userId: string) => string | undefined;
  coordinator: TurnCoordinator;
  getSlackAgent: (userId: string) => Agent;
  onUserMessage?: (event: { turnKey: string; userId: string; content: string }) => void;
  onAssistantMessage?: (event: { turnKey: string; userId: string; content: string; done: boolean }) => void;
  onToolCalls?: (event: { turnKey: string; userId: string; toolCalls: ToolCall[] }) => void;
  onToolResult?: (event: { turnKey: string; userId: string; toolCall: ToolCall; toolResult: ToolResult }) => void;
  onError?: (message: string) => void;
  /** A Slack user redeemed the pairing code. */
  onPaired?: (userId: string) => void;
  /** Connecting, connected, or failed (bad token, missing plan). */
  onStatus?: (status: SlackBridgeStatus) => void;
  /** Test seams. */
  api?: SlackApi;
  socketFactory?: SocketFactory;
  now?: () => number;
}

export type SlackBridgeState = "starting" | "running" | "bad-token" | "locked" | "owned-elsewhere" | "stopped";

export interface SlackBridgeStatus {
  state: SlackBridgeState;
  botName?: string;
  team?: string;
  lastError?: string;
}

export interface SlackBridgeHandle {
  start: () => void;
  stop: () => Promise<void>;
  sendDm: (userId: string, text: string) => Promise<void>;
  /** Send to every paired DM; one failure does not stop the others. */
  notify: (text: string) => Promise<void>;
  getStatus: () => SlackBridgeStatus;
}

export const BAD_TOKEN_MESSAGE =
  "Slack rejected the tokens. Bot tokens start with xoxb- and app tokens with xapp-; paste new ones in /slack.";

export const PAIR_HINT =
  "Not paired yet. In Cortex CLI type /slack, choose Show pairing code, then send `pair CODE` here.";

/** How long a message may sit before it is refused as stale (desktop: 120 s). */
const INBOUND_STALE_MS = 120_000;
/** Desktop: six messages per rolling minute. */
const INBOUND_RATE_MAX = 6;
const INBOUND_RATE_WINDOW_MS = 60_000;
/** Desktop queues at most three prompts while a run is busy. */
const INBOUND_QUEUE_MAX = 3;
const INBOUND_MAX_CHARS = 4_000;
const SEEN_MAX = 300;

/** A DM-only message that is not from a bot and not an edit/join/leave. */
export function isSlackDmMessage(event: SlackMessageEvent): boolean {
  if (event.type !== "message") return false;
  if (event.subtype !== undefined && event.subtype !== "file_share") return false;
  if (event.bot_id) return false;
  if (!event.channel || !event.user || !event.ts) return false;
  return event.channel_type === "im" || event.channel.startsWith("D");
}

export function normalizeInboundText(event: SlackMessageEvent): string {
  return fromSlackText(normalizeSlackCommand(event.text ?? "")).trim();
}

export function createSlackBridge(options: SlackBridgeOptions): SlackBridgeHandle {
  const api = options.api ?? new SlackApi({ botToken: options.botToken, appToken: options.appToken });
  const now = options.now ?? (() => Date.now());

  let running = false;
  let busy = false;
  let socket: SlackSocketMode | null = null;
  let ownershipTimer: ReturnType<typeof setInterval> | null = null;
  let status: SlackBridgeStatus = { state: "stopped" };

  const seen: string[] = [];
  const recentMessages: number[] = [];
  const queue: Array<{ userId: string; channel: string; text: string; displayText: string }> = [];

  const emit = (next: SlackBridgeStatus): void => {
    status = next;
    options.onStatus?.({ ...status });
  };

  const markSeen = (channel: string, ts: string): boolean => {
    const key = `${channel}:${ts}`;
    if (seen.includes(key)) return false;
    seen.push(key);
    if (seen.length > SEEN_MAX) seen.shift();
    return true;
  };

  const allowRate = (): boolean => {
    const moment = now();
    while (recentMessages.length && moment - recentMessages[0] > INBOUND_RATE_WINDOW_MS) {
      recentMessages.shift();
    }
    if (recentMessages.length >= INBOUND_RATE_MAX) return false;
    recentMessages.push(moment);
    return true;
  };

  const reply = async (channel: string, text: string): Promise<void> => {
    for (const part of splitSlackMessage(toSlackMrkdwn(text))) {
      await api.postMessage(channel, part);
    }
  };

  const pair = async (userId: string, channel: string, code: string): Promise<void> => {
    const result = redeemPairingCode(code, userId, channel);
    if (!result.ok) {
      await reply(channel, result.error);
      return;
    }
    options.onPaired?.(userId);
    await reply(channel, "Paired with Cortex CLI. Send a message here to run it as a prompt.");
  };

  const replyTurnError = async (channel: string, turnKey: string, userId: string, message: string): Promise<void> => {
    const text = `Error: ${message}`;
    options.onAssistantMessage?.({ turnKey, userId, content: text, done: true });
    try {
      await reply(channel, text);
    } catch {
      /* the user removed the app or the DM is closed */
    }
  };

  const runAgentTurn = async (
    userId: string,
    channel: string,
    promptText: string,
    displayText = promptText,
  ): Promise<void> => {
    const agent = options.getSlackAgent(userId);
    busy = true;
    try {
      await options.coordinator.run(async () => {
        const turnKey = `slack:${channel}:${now()}`;
        options.onUserMessage?.({ turnKey, userId, content: displayText });
        agent.setSendSlackFile((filePath) => sendFileToSlack(api, channel, filePath));

        try {
          const streamSettings = resolveSlackStreamSettings(loadUserSettings().slack);
          if (streamSettings.streaming === "off") {
            let acc = "";
            for await (const chunk of agent.processMessage(promptText)) {
              switch (chunk.type) {
                case "content":
                  if (chunk.content) {
                    acc += chunk.content;
                    options.onAssistantMessage?.({ turnKey, userId, content: acc, done: false });
                  }
                  break;
                case "tool_calls":
                  if (chunk.toolCalls) options.onToolCalls?.({ turnKey, userId, toolCalls: chunk.toolCalls });
                  break;
                case "tool_result":
                  if (chunk.toolCall && chunk.toolResult) {
                    options.onToolResult?.({
                      turnKey,
                      userId,
                      toolCall: chunk.toolCall,
                      toolResult: chunk.toolResult,
                    });
                  }
                  break;
                default:
                  break;
              }
            }

            const trimmed = acc.trim() || "(no text output)";
            options.onAssistantMessage?.({ turnKey, userId, content: trimmed, done: true });
            for (const part of splitSlackMessage(toSlackMrkdwn(trimmed))) {
              await api.postMessage(channel, part);
            }
            return;
          }

          await runSlackPartialReply({
            api,
            channel,
            stream: agent.processMessage(promptText),
            onAssistantMessage: (event) =>
              options.onAssistantMessage?.({ turnKey, userId, content: event.content, done: event.done }),
            onToolCalls: (toolCalls) => options.onToolCalls?.({ turnKey, userId, toolCalls }),
            onToolResult: (event) =>
              options.onToolResult?.({
                turnKey,
                userId,
                toolCall: event.toolCall,
                toolResult: event.toolResult,
              }),
          });
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          await replyTurnError(channel, turnKey, userId, message);
        } finally {
          agent.setSendSlackFile(null);
        }
      });
    } finally {
      busy = false;
      const next = queue.shift();
      if (next) void runAgentTurn(next.userId, next.channel, next.text, next.displayText);
    }
  };

  const handleCommand = async (userId: string, channel: string, command: string): Promise<boolean> => {
    const [name, ...rest] = command.split(/\s+/);
    switch (name.toLowerCase()) {
      case "/pair": {
        const code = rest.join(" ").trim();
        if (!code) {
          await reply(channel, PAIR_HINT);
          return true;
        }
        await pair(userId, channel, code);
        return true;
      }
      case "/start": {
        await reply(channel, `Cortex CLI on Slack. ${PAIR_HINT}`);
        return true;
      }
      case "/help": {
        await reply(
          channel,
          [
            "*Cortex CLI on Slack*",
            "`pair CODE` — link this DM to the computer",
            "`status` — is the bridge connected",
            "`help` — this list",
            "Anything else is sent to the agent as a prompt.",
          ].join("\n"),
        );
        return true;
      }
      case "/status": {
        const bot = status.botName ? ` as @${status.botName}` : "";
        const team = status.team ? ` in ${status.team}` : "";
        await reply(channel, `Cortex CLI is ${status.state}${bot}${team}.`);
        return true;
      }
      default:
        return false;
    }
  };

  const handleInbound = async (event: SlackMessageEvent): Promise<void> => {
    if (!isSlackDmMessage(event)) return;
    const channel = event.channel as string;
    const userId = event.user as string;
    const ts = event.ts as string;
    if (!markSeen(channel, ts)) return;

    const approved = options.getApprovedUserIds();
    const text = normalizeInboundText(event);

    // Pairing happens before the approved check: an unknown user is exactly
    // who needs it. `pair CODE`, `/pair CODE` and a bare code all work.
    if (!approved.includes(userId)) {
      const pairCode =
        /^\/pair\s+(.+)$/i.exec(text)?.[1] ??
        /^pair\s+(.+)$/i.exec(event.text ?? "")?.[1] ??
        (looksLikePairingCode(text) ? text : undefined);
      if (pairCode) {
        await pair(userId, channel, pairCode);
        return;
      }
      await reply(channel, PAIR_HINT);
      return;
    }

    // Remember where to deliver terminal-run reports (and replies after a
    // settings change). Slack DMs always carry the channel id.
    rememberDmChannel(userId, channel);

    // Stale: a message held while the app was offline must not run minutes
    // later. Desktop uses the same 120 s window.
    const sentAt = Number(ts) * 1000;
    if (Number.isFinite(sentAt) && now() - sentAt > INBOUND_STALE_MS) {
      await reply(channel, "That message is more than two minutes old, so it was not run. Send it again.");
      return;
    }

    if (!allowRate()) {
      await reply(channel, "Too many messages. Wait a minute, then send it again.");
      return;
    }

    if (text.length > INBOUND_MAX_CHARS) {
      await reply(channel, `Too long: ${text.length} characters. Keep a prompt under ${INBOUND_MAX_CHARS}.`);
      return;
    }

    // Slack has no voice event: a clip is an ordinary file on a file_share
    // message, usually `video/mp4` with no video track. A clip wins over a
    // caption, because Slack sometimes fills `text` for an audio message.
    const audio = getSlackAudioSource(event);

    if (!text && !audio) {
      await reply(channel, "Only text, pictures and voice clips reach Cortex CLI on Slack. Other files are not read.");
      return;
    }

    if (text.startsWith("/") && (await handleCommand(userId, channel, text))) return;

    if (!slackPromptsAllowed(loadUserSettings().slack)) {
      await reply(channel, "Prompts from Slack are off in Cortex CLI. Turn on Allow prompts in /slack.");
      return;
    }

    // The plan can lapse while the bridge runs; the answer is cached for ten
    // minutes, exactly like Telegram.
    const access = await checkAccess("Slack");
    if (!access.ok) {
      await reply(channel, access.message);
      return;
    }

    let promptText = text;
    let displayText = text;
    if (audio) {
      try {
        const transcribed = await transcribeSlackAudioMessage({
          api,
          source: audio,
          slackSettings: loadUserSettings().slack,
        });
        promptText = transcribed.promptText;
        displayText = transcribed.userContent;
      } catch (error) {
        // The server's own sentence already names a missing plan, a large
        // recording or a transport failure.
        await reply(channel, error instanceof Error ? error.message : String(error));
        return;
      }
    }

    if (busy) {
      if (queue.length >= INBOUND_QUEUE_MAX) {
        await reply(
          channel,
          `The agent is busy and ${INBOUND_QUEUE_MAX} prompts are already waiting. Try again when it finishes.`,
        );
        return;
      }
      queue.push({ userId, channel, text: promptText, displayText });
      await reply(channel, `Queued (${queue.length} waiting). The agent is finishing the current run.`);
      return;
    }

    await runAgentTurn(userId, channel, promptText, displayText);
  };

  const handleEvent = (event: SlackMessageEvent): void => {
    void handleInbound(event).catch((error: unknown) => {
      options.onError?.(error instanceof Error ? error.message : String(error));
    });
  };

  const connect = async (): Promise<void> => {
    const auth = await api.authTest();
    if (!auth.ok) {
      running = false;
      const message = auth.error === "invalid_auth" || auth.error === "not_authed" ? BAD_TOKEN_MESSAGE : auth.error;
      emit({ state: "bad-token", lastError: message });
      options.onError?.(message ?? "Slack authentication failed.");
      return;
    }

    emit({ state: "starting", botName: auth.userName, team: auth.team });

    socket = new SlackSocketMode({
      openUrl: () => api.openSocketUrl(),
      onEvent: handleEvent,
      onState: (state: SocketState) => {
        if (state === "connected") {
          emit({ state: "running", botName: auth.userName, team: auth.team });
        } else if (state === "disconnected" && running) {
          emit({ state: "starting", botName: auth.userName, team: auth.team, lastError: "Reconnecting…" });
        }
      },
      socketFactory: options.socketFactory,
    });
    socket.start();
  };

  const releaseAndStop = async (): Promise<void> => {
    if (ownershipTimer) {
      clearInterval(ownershipTimer);
      ownershipTimer = null;
    }
    running = false;
    socket?.stop();
    socket = null;
    busy = false;
    queue.length = 0;
    releaseRemoteLock("slack", "cli");
    emit({ state: "stopped" });
  };

  return {
    start(): void {
      if (running) return;
      running = true;
      emit({ state: "starting" });
      // Slack is a Cortex plan service, as in Desktop: check before connecting.
      void checkAccess("Slack").then((access) => {
        if (!running) return;
        if (!access.ok) {
          running = false;
          emit({ state: "locked", lastError: access.message });
          options.onError?.(access.message);
          return;
        }
        // Shared state v1: Slack distributes events across Socket Mode
        // connections, so two clients can each run a different message. Only
        // the lock owner connects.
        const owner = acquireRemoteLock("slack", "cli");
        if (!owner.ok) {
          running = false;
          emit({
            state: "owned-elsewhere",
            lastError:
              owner.holder.app === "desktop"
                ? `Slack is handled by Cortex Desktop (pid ${owner.holder.pid}). Take over in /slack, or close Desktop.`
                : `Slack is handled by another Cortex client (pid ${owner.holder.pid}).`,
          });
          return;
        }
        void connect().catch((error: unknown) => {
          running = false;
          releaseRemoteLock("slack", "cli");
          emit({ state: "stopped", lastError: error instanceof Error ? error.message : String(error) });
          options.onError?.(error instanceof Error ? error.message : String(error));
        });
        ownershipTimer = setInterval(() => {
          if (running && !ownsRemoteLock("slack", "cli")) {
            emit({ state: "stopped", lastError: "Another Cortex client took over Slack." });
            void releaseAndStop();
          }
        }, 15_000);
      });
    },

    async stop(): Promise<void> {
      await releaseAndStop();
    },

    async notify(text: string): Promise<void> {
      const settings = loadUserSettings().slack;
      for (const userId of options.getApprovedUserIds()) {
        const channel = settings?.dmByUserId?.[userId] ?? options.getDmChannel(userId);
        if (!channel) continue;
        try {
          for (const part of splitSlackMessage(toSlackMrkdwn(text))) {
            await api.postMessage(channel, part);
          }
        } catch {
          // A user who removed the app must not stop the others.
        }
      }
    },

    async sendDm(userId: string, text: string): Promise<void> {
      const channel = loadUserSettings().slack?.dmByUserId?.[userId] ?? options.getDmChannel(userId);
      if (!channel) throw new Error("No Slack DM channel for that user; pair again.");
      for (const part of splitSlackMessage(toSlackMrkdwn(text))) {
        await api.postMessage(channel, part);
      }
    },

    getStatus(): SlackBridgeStatus {
      return { ...status };
    },
  };
}
