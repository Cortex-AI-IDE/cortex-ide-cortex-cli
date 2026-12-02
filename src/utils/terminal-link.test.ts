import { describe, expect, it } from "vitest";
import { terminalLink } from "./terminal-link";

const URL = "https://cortex-ide.app/account/login/?next=%2Fapi%2Fv1%2Fauth%2Fauthorize%2F";

describe("terminalLink", () => {
  it("wraps the label in an OSC 8 hyperlink", () => {
    expect(terminalLink(URL, URL, true)).toBe(`\u001b]8;;${URL}\u001b\\${URL}\u001b]8;;\u001b\\`);
  });

  it("shows the label and the URL when the terminal cannot click", () => {
    expect(terminalLink(URL, "Sign in", false)).toBe(`Sign in ${URL}`);
  });

  it("keeps a label that differs from the target", () => {
    expect(terminalLink(URL, "Sign in", true)).toBe(`\u001b]8;;${URL}\u001b\\Sign in\u001b]8;;\u001b\\`);
  });
});
