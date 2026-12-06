import { describe, expect, it } from "vitest";
import { escapeSlackText, fromSlackText, normalizeSlackCommand, toSlackMrkdwn } from "./format";

describe("Slack formatting", () => {
  it("escapes the three characters Slack treats specially", () => {
    expect(escapeSlackText("a & b < c > d")).toBe("a &amp; b &lt; c &gt; d");
  });

  it("turns Markdown into Slack mrkdwn", () => {
    expect(toSlackMrkdwn("**bold** and *italic*")).toBe("*bold* and *italic*");
    expect(toSlackMrkdwn("## Heading")).toBe("*Heading*");
    expect(toSlackMrkdwn("see [docs](https://example.com/x)")).toBe("see <https://example.com/x|docs>");
  });

  it("leaves code alone, including a < and a ** inside it", () => {
    expect(toSlackMrkdwn("`a < b ** c`")).toBe("`a < b ** c`");
    expect(toSlackMrkdwn("```\nif (a < b) **x**\n```")).toBe("```\nif (a < b) **x**\n```");
  });

  it("does not let a generated link be escaped afterwards", () => {
    expect(toSlackMrkdwn("[a](https://x.test/?a=1&b=2)")).toBe("<https://x.test/?a=1&b=2|a>");
  });

  it("unescapes an inbound message the way Slack sent it", () => {
    expect(fromSlackText("hi <@U123> see <https://x.test|site> &amp; more")).toBe("hi @U123 see https://x.test & more");
    expect(fromSlackText("&lt;script&gt;")).toBe("<script>");
  });

  it("accepts pair/status/help without the slash Slack reserves", () => {
    expect(normalizeSlackCommand("pair ABCD2345")).toBe("/pair ABCD2345");
    expect(normalizeSlackCommand("PAIR abcd2345")).toBe("/pair abcd2345");
    expect(normalizeSlackCommand("status.")).toBe("/status");
    expect(normalizeSlackCommand("help")).toBe("/help");
    expect(normalizeSlackCommand("pair")).toBe("pair");
    expect(normalizeSlackCommand("please pair this")).toBe("please pair this");
  });
});
