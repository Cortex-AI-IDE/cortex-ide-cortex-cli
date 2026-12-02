import { describe, expect, it } from "vitest";
import { buildHomebrewFormula, parseChecksums } from "./build-homebrew-formula";

const sha = (c: string) => c.repeat(64);
const CHECKSUMS = [
  `${sha("a")}  cortex-darwin-arm64`,
  `${sha("b")}  cortex-darwin-x64`,
  `${sha("c")}  cortex-linux-arm64`,
  `${sha("d")} *cortex-linux-x64`,
  `${sha("e")}  cortex-windows-x64.exe`,
].join("\n");

describe("buildHomebrewFormula", () => {
  it("parses sha256sum and shasum lines", () => {
    const sums = parseChecksums(CHECKSUMS);
    expect(sums.get("cortex-linux-x64")).toBe(sha("d"));
    expect(sums.size).toBe(5);
  });

  it("pins every macOS and Linux binary to its release URL and checksum", () => {
    const formula = buildHomebrewFormula({
      version: "1.2.0",
      tag: "cortex@1.2.0",
      repo: "acme/cortex-cli",
      checksums: CHECKSUMS,
    });
    expect(formula).toContain('version "1.2.0"');
    expect(formula).toContain(
      'url "https://github.com/acme/cortex-cli/releases/download/cortex%401.2.0/cortex-darwin-arm64"',
    );
    for (const c of ["a", "b", "c", "d"]) expect(formula).toContain(`sha256 "${sha(c)}"`);
    expect(formula).not.toContain("windows");
    expect(formula).toContain('bin.install Dir["cortex-*"].first => "cortex"');
  });

  it("downloads through the counted cortex-ide.app path for the Cortex repository", () => {
    const formula = buildHomebrewFormula({
      version: "1.1.11",
      tag: "cortex@1.1.11",
      repo: "Cortex-AI-IDE/cortex-ide-cortex-cli",
      checksums: CHECKSUMS,
    });
    expect(formula).toContain('url "https://cortex-ide.app/cli/download/brew/1.1.11/cortex-darwin-arm64"');
    expect(formula).toContain('url "https://cortex-ide.app/cli/download/brew/1.1.11/cortex-linux-x64"');
    expect(formula).not.toContain("github.com");
  });

  it("refuses to write a formula with a missing binary", () => {
    expect(() =>
      buildHomebrewFormula({
        version: "1.2.0",
        tag: "cortex@1.2.0",
        repo: "acme/cortex-cli",
        checksums: `${sha("a")}  cortex-darwin-arm64`,
      }),
    ).toThrow(/cortex-darwin-x64/);
  });
});
