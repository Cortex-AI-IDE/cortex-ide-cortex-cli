import type { StreamChunk, ToolCall, ToolResult } from "../types/index";
import type { SlackApi } from "./api";
import { toSlackMrkdwn } from "./format";
import { splitSlackMessage } from "./limits";

/**
 * Live preview in Slack: post one message once real text exists, then edit it.
 *
 * Slack rate-limits `chat.update` to roughly one call per second per channel,
 * so edits are at least 1.1 s apart and need 48 new characters. The final text
 * is always flushed. If editing breaks, the turn falls back to send-only.
 */

const EDIT_THROTTLE_MS = 1100;
const EDIT_MIN_CHARS = 48;

export interface SlackPartialReplyArgs {
  api: SlackApi;
  channel: string;
  stream: AsyncGenerator<StreamChunk>;
  onAssistantMessage?: (event: { content: string; done: boolean }) => void;
  onToolCalls?: (toolCalls: ToolCall[]) => void;
  onToolResult?: (event: { toolCall: ToolCall; toolResult: ToolResult }) => void;
}

export async function runSlackPartialReply(args: SlackPartialReplyArgs): Promise<void> {
  let acc = "";
  let sentTs: string | null = null;
  let lastSentAt = 0;
  let lastSentChars = 0;
  let previewBroken = false;

  const flush = async (text: string): Promise<void> => {
    if (!text) return;
    if (!sentTs) {
      sentTs = await args.api.postMessage(args.channel, text);
      previewBroken = sentTs === null;
      lastSentAt = Date.now();
      lastSentChars = text.length;
      return;
    }
    const ok = await args.api.updateMessage(args.channel, sentTs, text);
    if (!ok) previewBroken = true;
    lastSentAt = Date.now();
    lastSentChars = text.length;
  };

  for await (const chunk of args.stream) {
    switch (chunk.type) {
      case "content": {
        if (!chunk.content) break;
        acc += chunk.content;
        args.onAssistantMessage?.({ content: acc, done: false });
        const elapsed = Date.now() - lastSentAt;
        const grew = acc.length - lastSentChars;
        if (!previewBroken && (sentTs === null || (elapsed >= EDIT_THROTTLE_MS && grew >= EDIT_MIN_CHARS))) {
          await flush(toSlackMrkdwn(acc));
        }
        break;
      }
      case "tool_calls":
        if (chunk.toolCalls) args.onToolCalls?.(chunk.toolCalls);
        break;
      case "tool_result":
        if (chunk.toolCall && chunk.toolResult) {
          args.onToolResult?.({ toolCall: chunk.toolCall, toolResult: chunk.toolResult });
        }
        break;
      default:
        break;
    }
  }

  const finalText = toSlackMrkdwn(acc.trim() || "(no text output)");
  const parts = splitSlackMessage(finalText);

  if (sentTs && !previewBroken) {
    // The final edit is the answer: if Slack refuses it, post it instead so
    // the user never loses the last paragraphs.
    const edited = await args.api.updateMessage(args.channel, sentTs, parts[0] ?? finalText);
    if (!edited) await args.api.postMessage(args.channel, parts[0] ?? finalText);
  } else if (!sentTs) {
    const first = await args.api.postMessage(args.channel, parts[0] ?? finalText);
    sentTs = first;
  } else {
    // The preview stopped accepting edits; make sure the answer still arrives.
    await args.api.postMessage(args.channel, parts[0] ?? finalText);
  }

  for (const part of parts.slice(1)) {
    await args.api.postMessage(args.channel, part);
  }

  args.onAssistantMessage?.({ content: acc.trim() || "(no text output)", done: true });
}
