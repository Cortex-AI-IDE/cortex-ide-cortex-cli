import { describe, expect, it, vi } from "vitest";
import type { StreamChunk } from "../types/index";
import type { SlackApi } from "./api";
import { runSlackPartialReply } from "./preview";

function fakeApi(updateWorks: boolean) {
  const posts: string[] = [];
  const updates: string[] = [];
  const api = {
    postMessage: async (_channel: string, text: string) => {
      posts.push(text);
      return "100.1";
    },
    updateMessage: async (_channel: string, _ts: string, text: string) => {
      if (!updateWorks) return false;
      updates.push(text);
      return true;
    },
  };
  return { api: api as unknown as SlackApi, posts, updates };
}

async function* chunks(...values: string[]): AsyncGenerator<StreamChunk> {
  for (const content of values) {
    yield { type: "content", content };
  }
}

describe("Slack live preview", () => {
  it("posts once, then edits the same message and flushes the final answer", async () => {
    const { api, posts, updates } = fakeApi(true);
    const done = vi.fn();

    await runSlackPartialReply({
      api,
      channel: "D1",
      stream: chunks("Hello ", "**world**"),
      onAssistantMessage: done,
    });

    expect(posts).toHaveLength(1);
    expect(posts[0]).toBe("Hello ");
    expect(updates.at(-1)).toBe("Hello *world*");
    expect(done).toHaveBeenLastCalledWith({ content: "Hello **world**", done: true });
  });

  it("falls back to a new message when edits stop working", async () => {
    const { api, posts } = fakeApi(false);

    await runSlackPartialReply({ api, channel: "D1", stream: chunks("first") });

    // The first post, then the final text as a second post because chat.update failed.
    expect(posts).toEqual(["first", "first"]);
  });

  it("says so when the agent produced no text", async () => {
    const { api, posts } = fakeApi(true);
    await runSlackPartialReply({ api, channel: "D1", stream: chunks() });
    expect(posts).toContain("(no text output)");
  });
});
