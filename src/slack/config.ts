/**
 * Slack app constants and token validation.
 *
 * Desktop keeps the two tokens in the OS keyring. The CLI has no keyring, so
 * `getSlackBotToken()` / `getSlackAppToken()` in utils/settings.ts read them
 * from user settings (or SLACK_BOT_TOKEN / SLACK_APP_TOKEN).
 *
 * Both tokens are required. The bot token posts, edits, reacts and uploads;
 * the app token only opens Socket Mode, which is an outgoing WebSocket, so
 * Slack needs no public URL or inbound port and the Cortex server is not
 * involved.
 */

export const SLACK_API = "https://slack.com/api/";

/** Chat tab name shown in Slack. */
export const SLACK_APP_NAME = "Cortex";

/** Slack rejects bot tokens that are not xoxb-… (20–250 url-safe characters). */
const BOT_TOKEN_RE = /^xoxb-[0-9A-Za-z-]{20,250}$/;
/** App-level tokens (Socket Mode) are xapp-… . */
const APP_TOKEN_RE = /^xapp-[0-9A-Za-z-]{20,250}$/;

/** Every scope the client uses. Nothing reads channels: the app lives in its own DM. */
export const SLACK_BOT_SCOPES = [
  "chat:write",
  "im:history",
  "im:read",
  "im:write",
  "reactions:write",
  "files:read",
  "files:write",
] as const;

/** The only event subscription needed: direct messages to the bot. */
export const SLACK_BOT_EVENTS = ["message.im"] as const;

export function isSlackBotToken(value: string | undefined): boolean {
  return Boolean(value && BOT_TOKEN_RE.test(value.trim()));
}

export function isSlackAppToken(value: string | undefined): boolean {
  return Boolean(value && APP_TOKEN_RE.test(value.trim()));
}

/** Strip whitespace and the quotes people copy along with a token. */
export function cleanSlackToken(value: string | undefined): string {
  return (value ?? "").trim().replace(/^['"]|['"]$/g, "");
}

/** The Slack app this feature needs, pre-filled for Slack's manifest flow. */
export function slackAppManifest(): Record<string, unknown> {
  return {
    _metadata: { major_version: 1 },
    display_information: {
      name: SLACK_APP_NAME,
      description: "Run reports and prompts for Cortex AI IDE on your computer.",
      background_color: "#1f1f24",
    },
    features: {
      app_home: {
        home_tab_enabled: false,
        messages_tab_enabled: true,
        messages_tab_read_only_enabled: false,
      },
      bot_user: { display_name: SLACK_APP_NAME, always_online: true },
    },
    oauth_config: { scopes: { bot: [...SLACK_BOT_SCOPES] } },
    settings: {
      event_subscriptions: { bot_events: [...SLACK_BOT_EVENTS] },
      interactivity: { is_enabled: false },
      org_deploy_enabled: false,
      socket_mode_enabled: true,
      token_rotation_enabled: false,
    },
  };
}

/** Slack's documented "create an app from a manifest" link. */
export function slackCreateAppUrl(): string {
  const blob = JSON.stringify(slackAppManifest());
  return `https://api.slack.com/apps?new_app=1&manifest_json=${encodeURIComponent(blob)}`;
}
