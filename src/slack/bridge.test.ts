import { describe, expect, it } from "vitest";
import { createTurnCoordinator } from "../telegram/turn-coordinator";
import { createSlackBridge, isSlackDmMessage, normalizeInboundText } from "./bridge";

function fakeApi() {
  const posts: Array<{ channel: string; text: string }> = [];
  return {
    posts,
    postMessage: async (channel: string, text: string) => {
      posts.push({ channel, text });
      return "1.2";
    },
    updateMessage: async () => true,
    authTest: async () => ({ ok: true, userName: "cortex", team: "Acme" }),
    openSocketUrl: async () => null,
  };
}

describe("Slack inbound shape", () => {
  it("accepts only real DMs from people, not channels or bots", () => {
    expect(isSlackDmMessage({ type: "message", channel: "D1", channel_type: "im", user: "U1", ts: "1.2" })).toBe(true);
    // Older events may omit channel_type; a D… id is enough.
    expect(isSlackDmMessage({ type: "message", channel: "D9", user: "U1", ts: "1.2" })).toBe(true);
    expect(isSlackDmMessage({ type: "message", channel: "C1", channel_type: "channel", user: "U1", ts: "1.2" })).toBe(
      false,
    );
    expect(
      isSlackDmMessage({ type: "message", channel: "D1", channel_type: "im", user: "U1", ts: "1.2", bot_id: "B1" }),
    ).toBe(false);
    // Edits, joins and leaves carry a subtype.
    expect(
      isSlackDmMessage({
        type: "message",
        subtype: "message_changed",
        channel: "D1",
        channel_type: "im",
        user: "U1",
        ts: "1.2",
      }),
    ).toBe(false);
    expect(isSlackDmMessage({ type: "message", channel: "D1", channel_type: "im", ts: "1.2" })).toBe(false);
    // A voice clip arrives as a file_share message and must reach the audio path.
    expect(
      isSlackDmMessage({
        type: "message",
        subtype: "file_share",
        channel: "D1",
        channel_type: "im",
        user: "U1",
        ts: "1.2",
      }),
    ).toBe(true);
  });

  it("normalizes the bare commands Slack users type and undoes Slack markup", () => {
    expect(normalizeInboundText({ text: "pair ABCD2345" })).toBe("/pair ABCD2345");
    expect(normalizeInboundText({ text: "status" })).toBe("/status");
    expect(normalizeInboundText({ text: "see <https://x.test|the docs>" })).toBe("see https://x.test");
    expect(normalizeInboundText({ text: "a &amp; b" })).toBe("a & b");
  });
});

describe("Slack run reports", () => {
  it("sends to every paired DM and converts the Markdown", async () => {
    const api = fakeApi();
    const bridge = createSlackBridge({
      botToken: "x",
      appToken: "y",
      api: api as never,
      getApprovedUserIds: () => ["U1", "U2"],
      getDmChannel: (userId) => (userId === "U1" ? "D1" : "D2"),
      coordinator: createTurnCoordinator(),
      getSlackAgent: () => {
        throw new Error("not used by a report");
      },
    });

    await bridge.notify("**Run finished** in app");

    expect(api.posts).toEqual([
      { channel: "D1", text: "*Run finished* in app" },
      { channel: "D2", text: "*Run finished* in app" },
    ]);
  });

  it("refuses to send to a user whose DM channel is not known", async () => {
    const api = fakeApi();
    const bridge = createSlackBridge({
      botToken: "x",
      appToken: "y",
      api: api as never,
      getApprovedUserIds: () => ["U1"],
      getDmChannel: () => undefined,
      coordinator: createTurnCoordinator(),
      getSlackAgent: () => {
        throw new Error("not used");
      },
    });

    await expect(bridge.sendDm("U1", "hi")).rejects.toThrow(/pair again/);
  });
});
