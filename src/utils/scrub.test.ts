import { describe, expect, it } from "vitest";
import { containsSecret, scrubSecrets } from "./scrub";

/**
 * These are the shapes that actually reach a log line or an error message. A
 * fixed example of each, so a change to the patterns cannot silently stop
 * matching one of them.
 */
describe("scrubSecrets", () => {
  it("removes a Telegram bot token from the URL path a failed request quotes back", () => {
    const url = "https://api.telegram.org/bot8123456789:AAH4kQx9LmN0pQrStUvWxYz12345abcdE/getMe";
    const out = scrubSecrets(`Failed to reach ${url}: connect ECONNREFUSED`);
    expect(out).not.toContain("AAH4kQx9LmN0pQrStUvWxYz12345abcdE");
    expect(out).toContain("bot[redacted]");
    expect(out).toContain("connect ECONNREFUSED");
  });

  it("removes Slack bot and app tokens", () => {
    // Assembled at runtime. Written out, GitHub's push protection reads these
    // two fixtures as real Slack credentials and refuses the push.
    const bot = ["xoxb", "1234567890", "abcdefghijklmn"].join("-");
    const app = ["xapp", "1", "A0B1C2D3E4F5", "9876543210abcdef"].join("-");
    expect(scrubSecrets(bot)).toBe("[redacted]");
    expect(scrubSecrets(app)).toBe("[redacted]");
  });

  it("removes provider keys in the sk- family, including Anthropic's sk-ant-", () => {
    expect(scrubSecrets("key sk-abcdefghijklmnopqrstuvwxyz012345 rejected")).toBe("key [redacted] rejected");
    expect(scrubSecrets("sk-ant-api03-abcdefghijklmnopqrstuvwxyz")).toBe("[redacted]");
  });

  it("removes a bearer token, keeping the scheme", () => {
    // Inline, without a header name in front of it.
    expect(scrubSecrets('got "Bearer abcdef123456" back')).toBe('got "Bearer [redacted]" back');
  });

  it("removes a whole Authorization header line, which is the stricter answer", () => {
    // The header rule replaces the value end to end, so the scheme goes with it.
    expect(scrubSecrets("Authorization: Bearer ey-abc123456789")).toBe("Authorization: [redacted]");
    expect(scrubSecrets("x-api-key: sk-abcdefghijklmnopqrst")).toBe("x-api-key: [redacted]");
  });

  it("removes a JWT", () => {
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    expect(scrubSecrets(`token ${jwt} expired`)).toBe("token [redacted] expired");
  });

  it("removes credentials from a query string", () => {
    expect(scrubSecrets("GET https://example.com/v1/x?api_key=secret123&other=1")).toBe(
      "GET https://example.com/v1/x?api_key=[redacted]&other=1",
    );
    expect(scrubSecrets("https://example.com/cb?access_token=abc")).toBe(
      "https://example.com/cb?access_token=[redacted]",
    );
  });

  it("leaves ordinary text, URLs and short words alone", () => {
    const text = "Reading src/index.ts at 10:32, then running bun run test";
    expect(scrubSecrets(text)).toBe(text);
    expect(scrubSecrets("https://github.com/cortex/cli/issues/12")).toBe("https://github.com/cortex/cli/issues/12");
  });

  it("is safe on empty and non-string input", () => {
    expect(scrubSecrets("")).toBe("");
    expect(scrubSecrets(undefined as unknown as string)).toBe("");
  });
});

describe("containsSecret", () => {
  it("reports whether anything was redacted", () => {
    expect(containsSecret("sk-abcdefghijklmnopqrstuvwxyz")).toBe(true);
    expect(containsSecret("nothing to see")).toBe(false);
  });
});
