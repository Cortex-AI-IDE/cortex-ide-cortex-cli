import { MAX_SLACK_TEXT } from "./format";

/**
 * Split a message into Slack-sized parts.
 *
 * Slack's limit is characters, not bytes. Prefer a newline, then a space, so a
 * word or a code line is not cut in half; fall back to a hard cut when a single
 * line is longer than the limit.
 */
export function splitSlackMessage(text: string, limit = MAX_SLACK_TEXT): string[] {
  if (!text) return [];
  const size = Math.max(1, limit);
  const parts: string[] = [];
  let rest = text;

  while (rest.length > size) {
    const window = rest.slice(0, size);
    const newline = window.lastIndexOf("\n");
    const space = window.lastIndexOf(" ");
    const cut = newline > size * 0.4 ? newline + 1 : space > size * 0.6 ? space + 1 : size;
    parts.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }

  if (rest) parts.push(rest);
  return parts;
}
