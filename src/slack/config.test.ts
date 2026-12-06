import { describe, expect, it } from "vitest";
import { cleanSlackToken, isSlackAppToken, isSlackBotToken, slackAppManifest, slackCreateAppUrl } from "./config";

describe("Slack token validation", () => {
  it("accepts the real shapes and rejects the other kind of token", () => {
    const bot = `xoxb-${"1".repeat(40)}`;
    const app = `xapp-${"1".repeat(40)}`;
    expect(isSlackBotToken(bot)).toBe(true);
    expect(isSlackBotToken(app)).toBe(false);
    expect(isSlackAppToken(app)).toBe(true);
    expect(isSlackAppToken(bot)).toBe(false);
    expect(isSlackBotToken("")).toBe(false);
    expect(isSlackBotToken(undefined)).toBe(false);
  });

  it("strips the quotes people copy along with a token", () => {
    expect(cleanSlackToken(" 'xoxb-123' ")).toBe("xoxb-123");
    expect(cleanSlackToken(undefined)).toBe("");
  });
});

describe("Slack app manifest", () => {
  it("uses Socket Mode, DMs only, and the scopes the client needs", () => {
    const manifest = slackAppManifest() as {
      oauth_config: { scopes: { bot: string[] } };
      settings: { socket_mode_enabled: boolean; event_subscriptions: { bot_events: string[] } };
    };
    expect(manifest.settings.socket_mode_enabled).toBe(true);
    expect(manifest.settings.event_subscriptions.bot_events).toEqual(["message.im"]);
    expect(manifest.oauth_config.scopes.bot).toContain("chat:write");
    expect(manifest.oauth_config.scopes.bot).toContain("files:write");
    // Nothing reads channels: the app lives in its own DM.
    expect(manifest.oauth_config.scopes.bot.some((s) => s.startsWith("channels:"))).toBe(false);
    expect(slackCreateAppUrl()).toContain("https://api.slack.com/apps?new_app=1&manifest_json=");
  });
});
