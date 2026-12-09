/**
 * Remove credentials from text before it leaves the process: a log line, an
 * error message shown in the transcript, or a tool result.
 *
 * The logger already drops an object field whose *name* looks secret, which
 * covers `{ apiKey: ... }`. It does not cover a secret that arrives inside a
 * *value*, and that is where the real ones live:
 *
 *   - Telegram puts the bot token in the URL path, so a failed request quotes
 *     it back: `https://api.telegram.org/bot123456:AA.../getMe`.
 *   - Slack bot and app tokens start with `xoxb-` / `xapp-`.
 *   - Provider keys start with `sk-` (OpenAI, Anthropic, DeepSeek, MiMo...).
 *   - Anything else can reach a query string (`?api_key=...`) or an
 *     `Authorization: Bearer ...` header in a message we did not write.
 *
 * One list of shapes, applied in one place, so a log line and a fetch error
 * redact the same things.
 */

const REDACTED = "[redacted]";

/**
 * Order matters where one shape can contain another: the Telegram pattern runs
 * before the generic `token=` query rule, and the header rule last, so a header
 * value is replaced whole rather than piece by piece.
 */
const RULES: Array<readonly [RegExp, string]> = [
  // Telegram bot token: <bot id>:<35 char secret>, normally inside a URL path.
  [/\bbot\d{5,}:[A-Za-z0-9_-]{20,}/g, `bot${REDACTED}`],
  // Slack bot / user / refresh (`xox*`) and app-level (`xapp-`) tokens.
  [/\bx(?:ox[abposre]|app)-[A-Za-z0-9-]{10,}/g, REDACTED],
  // Provider keys. `sk-ant-...` is matched by the same rule.
  [/\bsk-[A-Za-z0-9_-]{16,}/g, REDACTED],
  // GitHub tokens.
  [/\bgh[pousr]_[A-Za-z0-9]{16,}/g, REDACTED],
  // AWS access key id.
  [/\bAKIA[0-9A-Z]{16}\b/g, REDACTED],
  // JWT, which the account client and some providers use as a bearer token.
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g, REDACTED],
  // `Authorization: Bearer <secret>` written inline.
  [/\b(Bearer|Basic)(\s+)[A-Za-z0-9._~+/=-]{8,}/gi, `$1$2${REDACTED}`],
  // A whole header line.
  [/\b(authorization|x-api-key|api-key|cookie)(\s*:\s*)[^\r\n]+/gi, `$1$2${REDACTED}`],
  // Credentials in a query string.
  [
    /([?&](?:api[_-]?key|access[_-]?token|refresh[_-]?token|token|secret|password|signature|sig)=)[^&\s"'#]+/gi,
    `$1${REDACTED}`,
  ],
];

/**
 * Redact every credential shape above from `text`.
 *
 * Safe on any string, and returns it unchanged when nothing matches. A
 * non-string is returned as an empty string rather than throwing, so a caller
 * can pass `unknown` straight in.
 */
export function scrubSecrets(text: string): string {
  if (typeof text !== "string" || text.length === 0) return "";
  let out = text;
  for (const [pattern, replacement] of RULES) out = out.replace(pattern, replacement);
  return out;
}

/** True when `text` still contains something that looks like a credential. */
export function containsSecret(text: string): boolean {
  if (typeof text !== "string" || text.length === 0) return false;
  return scrubSecrets(text) !== text;
}
