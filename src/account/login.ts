import { randomBytes } from "crypto";
import http from "http";
import os from "os";
import packageJson from "../../package.json";
import { copyTextToHostClipboard } from "../utils/host-clipboard";
import { openUrl } from "../utils/open-url";
import { type CortexSession, type CortexUser, clearSession, loadSession, saveSession } from "./auth-store";
import { CortexApiError, cortexRequest, deviceInfo, getMe, NotSignedInError, publicRequest } from "./client";
import { loginPromptLines } from "./login-prompt";

/**
 * Sign in to the Cortex account, the way Desktop does.
 *
 * The server only hands an auth code to http://127.0.0.1:18923/callback
 * (api/auth_views.py _safe_redirect_uri), so the CLI listens on exactly that
 * address for one request, the same one Desktop uses. The session lands in
 * the file Desktop reads (auth-store.ts), so both apps are signed in.
 */

export const CALLBACK_PORT = 18923;
export const CALLBACK_URL = `http://127.0.0.1:${CALLBACK_PORT}/callback`;
const LOGIN_TIMEOUT_MS = 5 * 60 * 1000;

export type LoginResult =
  | { status: "signed-in"; user: CortexUser }
  | { status: "already-signed-in"; user: CortexUser | null };

const DONE_PAGE = `<!doctype html><meta charset="utf-8"><title>Cortex CLI</title>
<body style="font-family:system-ui,sans-serif;background:#0b1f16;color:#eef3ec;display:grid;place-items:center;height:100vh;margin:0">
<div style="text-align:center"><h1 style="font-weight:600">Signed in to Cortex CLI</h1>
<p style="color:#9fb5a3">You can close this tab and go back to your terminal.</p></div></body>`;

function sessionFrom(data: Record<string, unknown>): CortexSession {
  if (typeof data.access_token !== "string" || typeof data.refresh_token !== "string") {
    throw new CortexApiError("The Cortex server did not return a session.", 500);
  }
  return {
    access_token: data.access_token,
    refresh_token: data.refresh_token,
    expires_at: typeof data.expires_at === "string" ? data.expires_at : null,
    user: (data.user as CortexUser) ?? null,
  };
}

/**
 * A session that already works. Signing in again from this computer would
 * replace Desktop's sign-in (same device id) and Desktop would then delete
 * the shared file, so an existing session is kept instead.
 */
async function existingSession(): Promise<LoginResult | null> {
  if (!loadSession()) return null;
  try {
    return { status: "already-signed-in", user: await getMe() };
  } catch (err) {
    if (err instanceof NotSignedInError) return null; // expired or revoked: sign in afresh
    return { status: "already-signed-in", user: loadSession()?.user ?? null };
  }
}

/**
 * Open the sign-in page and report whether a browser really started.
 *
 * `spawn()` reports a missing program through an "error" event, not a throw,
 * so the previous version returned true even when nothing opened and the user
 * was left waiting five minutes. openUrl resolves only on the "spawn" event.
 */
export async function openInBrowser(url: string): Promise<boolean> {
  return openUrl(url);
}

/**
 * Wait for the browser to come back to the callback with `?code=&state=`.
 * Resolves with the code; rejects on a wrong state, a busy port or timeout.
 */
export function waitForCallback(
  expectedState: string,
  { port = CALLBACK_PORT, timeoutMs = LOGIN_TIMEOUT_MS }: { port?: number; timeoutMs?: number } = {},
): { ready: Promise<void>; code: Promise<string>; close: () => void } {
  let resolveCode: (code: string) => void = () => {};
  let rejectCode: (err: Error) => void = () => {};
  const code = new Promise<string>((resolve, reject) => {
    resolveCode = resolve;
    rejectCode = reject;
  });
  const server = http.createServer((req, res) => {
    const url = new URL(req.url ?? "/", `http://127.0.0.1:${port}`);
    if (url.pathname.replace(/\/$/, "") !== "/callback") {
      res.writeHead(404).end();
      return;
    }
    const got = url.searchParams.get("code") ?? "";
    if (!got || url.searchParams.get("state") !== expectedState) {
      res
        .writeHead(400, { "Content-Type": "text/plain; charset=utf-8" })
        .end("This sign-in link is not for this request.");
      rejectCode(new Error("The browser returned a sign-in for a different request. Run `cortex login` again."));
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" }).end(DONE_PAGE);
    resolveCode(got);
  });
  const timer = setTimeout(() => rejectCode(new Error("Sign-in timed out after 5 minutes.")), timeoutMs);
  const close = () => {
    clearTimeout(timer);
    server.close();
  };
  code.then(close, close);
  const ready = new Promise<void>((resolve, reject) => {
    server.once("error", (err: NodeJS.ErrnoException) => {
      const message =
        err.code === "EADDRINUSE"
          ? `Port ${port} is in use: Cortex Desktop may be signing in right now. Finish or cancel that, then run \`cortex login\` again.`
          : `Could not listen for the sign-in callback: ${err.message}`;
      rejectCode(new Error(message));
      reject(new Error(message));
    });
    server.listen(port, "127.0.0.1", () => resolve());
  });
  // A rejected `ready` is reported through `code` as well; keep it from being unhandled.
  ready.catch(() => {});
  return { ready, code, close };
}

/**
 * Sign in through the browser. `say` receives the lines to show the user
 * (the link, progress), so the TUI and the plain command can both use it.
 */
export async function loginWithBrowser(
  say: (line: string) => void = console.log,
  options: { clickable?: boolean } = {},
): Promise<LoginResult> {
  const existing = await existingSession();
  if (existing) return existing;

  const state = randomBytes(16).toString("hex");
  const callback = waitForCallback(state);
  try {
    await callback.ready;
    const login = await publicRequest(
      "GET",
      `/api/v1/auth/login/?${new URLSearchParams({ state, redirect_uri: CALLBACK_URL, os: os.type(), version: packageJson.version })}`,
    );
    const authUrl = typeof login.auth_url === "string" ? login.auth_url : "";
    if (!authUrl) throw new CortexApiError("The Cortex server did not return a sign-in link.", 500);
    // Put the link on the clipboard before opening anything: in WSL there is
    // no X or Wayland clipboard server, and the Windows one is one interop
    // call away. This is also the path that saves the user when no browser
    // opens at all.
    const opened = await openInBrowser(authUrl);
    const copied = copyTextToHostClipboard(authUrl);
    for (const line of loginPromptLines(authUrl, { opened, copied, clickable: options.clickable })) say(line);
    const code = await callback.code;
    const session = sessionFrom(
      await publicRequest("POST", "/api/v1/auth/callback/", { code, state, device_info: deviceInfo() }),
    );
    saveSession(session);
    return { status: "signed-in", user: session.user ?? {} };
  } finally {
    callback.close();
  }
}

/** Sign in with email and password, for machines without a browser. */
export async function loginWithPassword(email: string, password: string): Promise<LoginResult> {
  const existing = await existingSession();
  if (existing) return existing;
  const session = sessionFrom(
    await publicRequest("POST", "/api/v1/auth/login/credentials/", {
      email,
      password,
      device_info: deviceInfo(),
    }),
  );
  saveSession(session);
  return { status: "signed-in", user: session.user ?? {} };
}

/**
 * Sign out on the server and remove the saved session. Desktop shares it, so
 * this signs Cortex Desktop out on this computer too.
 */
export async function logout(): Promise<boolean> {
  if (!loadSession()) return false;
  try {
    await cortexRequest("POST", "/api/v1/auth/logout/");
  } catch {
    // Offline or already revoked: the local session is removed either way.
  }
  clearSession();
  return true;
}

/** Lines describing the account for `cortex account` and `/account`. */
export function describeAccount(user: CortexUser | null | undefined): string[] {
  if (!user) return ["Signed in to Cortex."];
  const lines = [`Signed in as ${user.email ?? user.display_name ?? "your Cortex account"}`];
  const plan = user.plan_display || user.plan;
  lines.push(user.has_subscription ? `Plan: ${plan ?? "active"}` : "Plan: none (voice notes need an active plan)");
  const voice = (user.voice_languages ?? []).map((l) => l.name ?? l.code);
  if (voice.length) lines.push(`Voice languages: ${voice.join(", ")}`);
  lines.push("Shared with Cortex Desktop on this computer.");
  return lines;
}
