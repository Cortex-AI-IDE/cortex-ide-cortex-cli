import { describe, expect, it } from "vitest";
import { isBinaryPaste, sanitizePastedFieldText } from "./field-paste";

describe("isBinaryPaste", () => {
  it("is true only for an explicitly binary paste", () => {
    expect(isBinaryPaste({ kind: "binary" })).toBe(true);
  });

  it("is false when the terminal gave no metadata", () => {
    expect(isBinaryPaste(undefined)).toBe(false);
    expect(isBinaryPaste({})).toBe(false);
  });

  it("is false for ordinary text metadata", () => {
    expect(isBinaryPaste({ kind: "text" })).toBe(false);
  });
});

describe("sanitizePastedFieldText", () => {
  it("returns null for an empty or whitespace-only paste", () => {
    expect(sanitizePastedFieldText("")).toBeNull();
    expect(sanitizePastedFieldText("   \n\t\n  ")).toBeNull();
  });

  it("keeps a sign-in URL intact, including query separators", () => {
    const url =
      "https://cortex-ide.app/account/login/?next=%2Fapi%2Fv1%2Fauth%2Fauthorize%2F%3Fredirect_uri%3Dhttp%253A%252F%252F127.0.0.1%253A18923%252Fcallback%26state%3D57ff861c&os=Linux";
    expect(sanitizePastedFieldText(url, { singleLine: true })).toBe(url);
  });

  it("drops the trailing newline most terminals append", () => {
    expect(sanitizePastedFieldText("npx\n", { singleLine: true })).toBe("npx");
    expect(sanitizePastedFieldText("npx\n")).toBe("npx");
  });

  it("takes only the first line for a single-line field", () => {
    expect(sanitizePastedFieldText("npx\n@modelcontextprotocol/server-github\n", { singleLine: true })).toBe("npx");
  });

  it("keeps every line for a multi-line field", () => {
    expect(sanitizePastedFieldText("-y\n@scope/server\n")).toBe("-y\n@scope/server");
  });

  it("normalizes CRLF and lone CR to LF", () => {
    expect(sanitizePastedFieldText("KEY=1\r\nOTHER=2\r")).toBe("KEY=1\nOTHER=2");
  });

  it("strips control characters a terminal may leave behind", () => {
    expect(sanitizePastedFieldText("\u0000npx\u0007", { singleLine: true })).toBe("npx");
    expect(sanitizePastedFieldText("\u001b[201~npx", { singleLine: true })).toBe("npx");
  });

  it("keeps tabs inside a multi-line field", () => {
    expect(sanitizePastedFieldText("a\tb")).toBe("a\tb");
  });

  it("returns null when a single-line paste is only control characters", () => {
    expect(sanitizePastedFieldText("\u0000\u0007", { singleLine: true })).toBeNull();
  });
});
