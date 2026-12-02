import os from "os";
import packageJson from "../../package.json";
import { getServerUrl } from "../providers/catalog";
import { type CortexSession, type CortexUser, clearSession, getDeviceId, loadSession, saveSession } from "./auth-store";

/**
 * Calls to the Cortex server as the signed-in account, the same endpoints
 * Desktop uses (src/core/cortex_api.py): a Bearer access token, one refresh
 * on 401, and the server's own words when it has signed this device out.
 */

const TIMEOUT_MS = 30_000;

export class NotSignedInError extends Error {
  constructor(message = "Not signed in to a Cortex account. Run `cortex login`.") {
    super(message);
    this.name = "NotSignedInError";
  }
}

export class CortexApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "CortexApiError";
  }
}

export function clientPlatform(): string {
  return `cli-${process.platform}`;
}

/** What the server may record about this device (api/devices.py keeps these keys). */
export function deviceInfo(): Record<string, string> {
  const info: Record<string, string> = {
    os: os.type(),
    os_version: os.release(),
    machine: os.arch(),
    app: "cortex_cli",
    app_version: packageJson.version,
    name: os.hostname().slice(0, 100),
  };
  const id = getDeviceId();
  if (id) info.device_id = id;
  return info;
}

function baseHeaders(): Record<string, string> {
  return {
    "Content-Type": "application/json",
    "X-Cortex-Version": packageJson.version,
    "X-Cortex-Platform": clientPlatform(),
  };
}

async function send(
  method: string,
  pathname: string,
  body: unknown,
  token: string | null,
): Promise<{ status: number; data: Record<string, unknown> }> {
  const headers = baseHeaders();
  if (token) headers.Authorization = `Bearer ${token}`;
  const response = await fetch(`${getServerUrl()}${pathname}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  let data: Record<string, unknown> = {};
  try {
    data = (await response.json()) as Record<string, unknown>;
  } catch {
    // Empty or non-JSON body.
  }
  return { status: response.status, data };
}

function describe(data: Record<string, unknown>, status: number): string {
  const detail = data.detail ?? data.error ?? data.message;
  return typeof detail === "string" && detail ? detail : `Cortex server answered ${status}.`;
}

/** A call without a session (sign-in endpoints). Throws CortexApiError on failure. */
export async function publicRequest(
  method: string,
  pathname: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  const { status, data } = await send(method, pathname, body, null);
  if (status >= 400) throw new CortexApiError(describe(data, status), status, String(data.error ?? ""));
  return data;
}

async function refresh(session: CortexSession): Promise<CortexSession> {
  const { status, data } = await send("POST", "/api/v1/auth/refresh/", { refresh_token: session.refresh_token }, null);
  if (status === 200 && typeof data.access_token === "string") {
    // Re-read first: Desktop may have written the file since this session was loaded.
    const latest = loadSession() ?? session;
    const next = {
      ...latest,
      access_token: data.access_token,
      expires_at: typeof data.expires_at === "string" ? data.expires_at : latest.expires_at,
    };
    saveSession(next);
    return next;
  }
  if (status === 401 && data.error === "session_revoked") {
    clearSession();
    throw new NotSignedInError(`${describe(data, status)} Run \`cortex login\` to sign in again.`);
  }
  if (status === 401) {
    clearSession();
    throw new NotSignedInError("Your Cortex sign-in has expired. Run `cortex login`.");
  }
  throw new CortexApiError(describe(data, status), status);
}

/** A call as the signed-in account. Refreshes the access token once if the server rejects it. */
export async function cortexRequest(
  method: string,
  pathname: string,
  body?: unknown,
): Promise<Record<string, unknown>> {
  let session = loadSession();
  if (!session) throw new NotSignedInError();
  let result = await send(method, pathname, body, session.access_token);
  if (result.status === 401) {
    session = await refresh(session);
    result = await send(method, pathname, body, session.access_token);
  }
  if (result.status === 401) {
    throw new NotSignedInError("The Cortex server did not accept this sign-in. Run `cortex login`.");
  }
  if (result.status >= 400) {
    throw new CortexApiError(describe(result.data, result.status), result.status, String(result.data.code ?? ""));
  }
  return result.data;
}

/** The signed-in account, refreshed from the server; also updates the saved copy. */
export async function getMe(): Promise<CortexUser> {
  const user = (await cortexRequest("GET", "/api/v1/auth/me/")) as CortexUser;
  const session = loadSession();
  if (session) saveSession({ ...session, user: { ...(session.user ?? {}), ...user } });
  return user;
}

/** The plan's licence key, which the subscription services (voice, OCR) take; "" without a plan. */
export async function getLicenseKey(): Promise<string> {
  const data = await cortexRequest("GET", "/api/v1/billing/subscription/");
  const nested = (data.data ?? data.subscription) as Record<string, unknown> | undefined;
  const key = data.license_key ?? nested?.license_key;
  return typeof key === "string" ? key : "";
}
