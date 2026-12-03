/**
 * install.sh download behaviour, run for real against a stand-in `curl`.
 *
 * The counted download (cortex-ide.app) must never decide whether an install
 * succeeds: a dead download base has to fall back to GitHub, and the SHA256 in
 * checksums.txt (always fetched from GitHub) has to match the binary installed.
 * CORTEX_CI=1 has to reach the server as X-Cortex-CI: 1 so test downloads are
 * not counted.
 */
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repoRoot = fileURLToPath(new URL("..", import.meta.url));
const installSh = path.join(repoRoot, "install.sh");
const assetName = `cortex-${os.platform()}-${os.arch()}`;

const FAKE_CURL = `#!/bin/sh
# Stand-in for curl: records the URL and any -H header, fails for the dead
# download base, and serves files out of $FAKE_CURL_DIR otherwise.
url=""
out=""
head=""
while [ $# -gt 0 ]; do
  case "$1" in
    -o) out="$2"; shift 2 ;;
    -H) printf 'HEADER:%s\\n' "$2" >> "$CURL_LOG"; shift 2 ;;
    --max-time) shift 2 ;;
    -*)
      case "$1" in *I*) head=1 ;; esac
      shift
      ;;
    *) url="$1"; shift ;;
  esac
done
if [ "$head" = "1" ]; then
  printf 'HEAD:%s\\n' "$url" >> "$CURL_LOG"
else
  printf 'URL:%s\\n' "$url" >> "$CURL_LOG"
fi
case "$url" in
  *dead.invalid*) echo "curl: (6) Could not resolve host: dead.invalid" >&2; exit 6 ;;
esac
name="\${url##*/}"
name="\${name%%\\?*}"
if [ "$head" = "1" ]; then
  if [ -f "$FAKE_CURL_DIR/$name" ]; then
    size=$(wc -c < "$FAKE_CURL_DIR/$name" | tr -d ' ')
    printf 'HTTP/1.1 200 OK\\r\\nContent-Length: %s\\r\\n\\r\\n' "$size"
    exit 0
  fi
  echo "curl: (22) The requested URL returned error: 404" >&2
  exit 22
fi
if [ -n "$out" ] && [ -f "$FAKE_CURL_DIR/$name" ]; then
  cp "$FAKE_CURL_DIR/$name" "$out"
  exit 0
fi
echo "curl: (22) The requested URL returned error: 404" >&2
exit 22
`;

interface Sandbox {
  home: string;
  curlLog: string;
  env: NodeJS.ProcessEnv;
}

function makeSandbox(): Sandbox {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-install-sh-"));
  const home = path.join(root, "home");
  const bin = path.join(root, "bin");
  const served = path.join(root, "served");
  for (const dir of [home, bin, served]) fs.mkdirSync(dir, { recursive: true });

  const curl = path.join(bin, "curl");
  fs.writeFileSync(curl, FAKE_CURL, { mode: 0o755 });

  const binary = `#!/bin/sh\necho 1.1.11\n`;
  const sha = createHash("sha256").update(binary).digest("hex");
  fs.writeFileSync(path.join(served, assetName), binary);
  fs.writeFileSync(path.join(served, "checksums.txt"), `${sha}  ${assetName}\n`);

  const curlLog = path.join(root, "curl.log");
  fs.writeFileSync(curlLog, "");

  const env: NodeJS.ProcessEnv = {
    ...process.env,
    HOME: home,
    PATH: `${bin}:/usr/local/bin:/usr/bin:/bin`,
    FAKE_CURL_DIR: served,
    CURL_LOG: curlLog,
  };
  // A developer or CI machine may already set these; every test sets its own.
  for (const key of ["CORTEX_VERSION", "CORTEX_RELEASES_REPO", "CORTEX_CI", "CORTEX_DOWNLOAD_BASE"]) {
    delete env[key];
  }

  return { home, curlLog, env };
}

function install(sandbox: Sandbox, env: NodeJS.ProcessEnv) {
  const result = spawnSync("bash", [installSh, "--version", "1.1.11", "--no-modify-path"], {
    env: { ...sandbox.env, ...env },
    encoding: "utf8",
  });
  const log = fs.readFileSync(sandbox.curlLog, "utf8").trim().split("\n");
  return { result, log, binaryPath: path.join(sandbox.home, ".cortex/cli/bin/cortex") };
}

describe.skipIf(process.platform === "win32")("install.sh counted download", () => {
  it("falls back to GitHub when the counted URL is unreachable", () => {
    const sandbox = makeSandbox();
    const { result, log, binaryPath } = install(sandbox, {
      CORTEX_DOWNLOAD_BASE: "http://dead.invalid/cli/download",
    });

    expect(result.status).toBe(0);
    expect(fs.readFileSync(binaryPath, "utf8")).toBe("#!/bin/sh\necho 1.1.11\n");

    const assetUrls = log.filter((line) => line.startsWith("URL:") && line.includes(assetName));
    expect(assetUrls[0]).toBe(`URL:http://dead.invalid/cli/download/${assetName}?v=1.1.11&via=install`);
    expect(assetUrls[1]).toBe(
      `URL:https://github.com/Cortex-AI-IDE/cortex-ide-cortex-cli/releases/download/cortex@1.1.11/${assetName}`,
    );
  });

  it("marks a CORTEX_CI=1 download so the server does not count it", () => {
    const sandbox = makeSandbox();
    const { result, log, binaryPath } = install(sandbox, {
      CORTEX_CI: "1",
      CORTEX_DOWNLOAD_BASE: "https://cortex-ide.app/cli/download",
    });

    expect(result.status).toBe(0);
    expect(fs.readFileSync(binaryPath, "utf8")).toBe("#!/bin/sh\necho 1.1.11\n");
    expect(log).toContain("HEADER:X-Cortex-CI: 1");
    // The counted URL served the file, so GitHub only had to send checksums.txt.
    expect(log.filter((line) => line.startsWith("URL:https://github.com/"))).toEqual([
      "URL:https://github.com/Cortex-AI-IDE/cortex-ide-cortex-cli/releases/download/cortex@1.1.11/checksums.txt",
    ]);
  });

  it("goes straight to GitHub with CORTEX_DOWNLOAD_BASE=off", () => {
    const sandbox = makeSandbox();
    const { result, log } = install(sandbox, { CORTEX_DOWNLOAD_BASE: "off" });

    expect(result.status).toBe(0);
    expect(log.some((line) => line.startsWith("URL:https://cortex-ide.app/"))).toBe(false);
    expect(log.some((line) => line.includes(`cortex@1.1.11/${assetName}`))).toBe(true);
  });

  it("reports each step: installing, download size, install path, run hint", () => {
    const sandbox = makeSandbox();
    const { result } = install(sandbox, { CORTEX_DOWNLOAD_BASE: "off" });
    const out = result.stdout;

    expect(result.status).toBe(0);
    // Piped output is one line per download: no carriage returns, no progress spam.
    expect(out).not.toContain("\r");
    expect(out).toContain(`Installing Cortex CLI 1.1.11 (${os.platform()}-`);
    expect(out).toMatch(/Downloading\.\.\. \d+\.\d MB \/ \d+\.\d MB \(100%\)/);
    expect(out).toContain(`Location: ${path.join(sandbox.home, ".cortex/cli/bin/cortex")}`);
    expect(out).toContain("Cortex CLI 1.1.11 installed.");
    expect(out).toMatch(/ {2}cortex +Start Cortex/);
    expect(out).toMatch(/ {2}cortex --help +See all commands/);
    expect(out).toMatch(/ {2}cortex uninstall +Remove Cortex/);
  });
});
