/**
 * Markdown -> Slack mrkdwn, and the reverse for inbound prompts.
 *
 * Slack renders a small dialect: *bold*, _italic_, ~strike~, `code`,
 * ```blocks``` and <https://url|label> links. It reads a bare `<` as the start
 * of a link or a mention, so plain text must escape &, < and >.
 *
 * Agent answers are Markdown. The desktop converts from the Telegram HTML its
 * monitor renders; the CLI has no such renderer, so this module converts the
 * Markdown the agent writes directly.
 */

/** Slack's own limit is 4,000 characters for a message; stay just under it. */
export const MAX_SLACK_TEXT = 3900;

/** Plain text made safe for Slack: only &, < and > are special. */
export function escapeSlackText(text: string): string {
  return String(text ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

/**
 * Convert the agent's Markdown to Slack mrkdwn.
 *
 * Code spans and fences are held out of every rewrite, so a `**` or a `#`
 * inside code is left exactly as written. Generated links are held too, since
 * Slack's `<url|label>` syntax must not be escaped afterwards.
 */
export function toSlackMrkdwn(markdown: string): string {
  const source = String(markdown ?? "");
  const held: string[] = [];
  // Private-use characters, not control characters: a real message cannot
  // contain them, so they cannot collide with the user's text.
  const hold = (value: string): string => {
    held.push(value);
    return `\uE000${held.length - 1}\uE001`;
  };

  let text = source;

  // Fenced code first, then inline code, so a ``` block is not seen as three
  // inline spans.
  text = text.replace(/```([\s\S]*?)```/g, (match) => hold(match));
  text = text.replace(/`([^`\n]+)`/g, (match) => hold(match));

  // [label](url) -> <url|label>; Slack reads | inside the label, so replace it.
  text = text.replace(/\[([^\]\n]+)\]\((https?:\/\/[^)\s]+)\)/g, (_match, label: string, url: string) => {
    const safeLabel = label.replace(/\|/g, "/").trim();
    return hold(safeLabel ? `<${url}|${safeLabel}>` : `<${url}>`);
  });

  // **bold** -> *bold*. Slack has no strong vs emphasis distinction.
  text = text.replace(/\*\*([^*\n]+)\*\*/g, "*$1*");

  // Markdown headings become a bold line, and list bullets are already valid.
  text = text.replace(/^#{1,6}[ \t]+(.+)$/gm, "*$1*");

  // Escape the remaining plain text.
  text = escapeSlackText(text);

  return text.replace(/\uE000(\d+)\uE001/g, (_match, index: string) => held[Number(index)] ?? "");
}

/**
 * A message as the user typed it. Slack sends links as <https://x|label>,
 * mentions as <@U123>, and escapes &, < and >.
 */
export function fromSlackText(text: string): string {
  let value = String(text ?? "");
  value = value.replace(/<(https?:\/\/[^|>]+)\|[^>]*>/g, "$1");
  value = value.replace(/<(https?:\/\/[^>]+)>/g, "$1");
  value = value.replace(/<mailto:([^|>]+)(?:\|[^>]*)?>/g, "$1");
  value = value.replace(/<@([A-Z0-9]+)(?:\|[^>]*)?>/g, "@$1");
  value = value.replace(/<#([A-Z0-9]+)\|([^>]*)>/g, "#$2");
  value = value.replace(/<!([a-z]+)(?:\|[^>]*)?>/g, "@$1");
  return value.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");
}

const BARE_COMMAND_RE = /^(help|status|start)[.!?]*$/i;
const BARE_PAIR_RE = /^pair\s+(\S+)$/i;

/**
 * Slack reserves a leading `/` for its own slash commands, so people type
 * `pair ABCD2345` and `help`. Turn whole-message forms into the commands the
 * bridge handles; leave everything else alone.
 */
export function normalizeSlackCommand(text: string): string {
  const body = String(text ?? "").trim();
  if (BARE_COMMAND_RE.test(body)) return `/${body.replace(/[.!?]+$/, "").toLowerCase()}`;
  const match = BARE_PAIR_RE.exec(body);
  if (match) return `/pair ${match[1]}`;
  return text;
}
