import { randomBytes } from "crypto";
import fs from "fs";
import os from "os";
import path from "path";

/**
 * The Cortex account session, shared with Cortex Desktop.
 *
 * Desktop keeps its sign-in in ~/.cortex/auth.json and this install's id in
 * ~/.cortex/device_id (src/core/cortex_api.py). The CLI uses the same two
 * files, so one computer is one signed-in device: signing in with either app
 * signs in both, and the pair uses one of the account's two device slots
 * instead of two. The file shape is Desktop's, field for field.
 */

export interface CortexUser {
  id?: number;
  email?: string;
  display_name?: string;
  plan?: string;
  plan_display?: string;
  has_subscription?: boolean;
  subscription_status?: string;
  subscription_expired?: boolean;
  voice_languages?: Array<{ code: string; name?: string; native?: string }>;
  [key: string]: unknown;
}

export interface CortexSession {
  access_token: string;
  refresh_token: string;
  expires_at?: string | null;
  user?: CortexUser | null;
}

const DEVICE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export function cortexAccountDir(homeDir = os.homedir()): string {
  return path.join(homeDir, ".cortex");
}

export function sessionPath(homeDir = os.homedir()): string {
  return path.join(cortexAccountDir(homeDir), "auth.json");
}

/** Write a secret file 0600 in a 0700 directory, atomically. */
function writeSecret(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Not supported on this filesystem; the file was created 0600 anyway.
  }
}

/** The saved session, read fresh each time (Desktop may have refreshed it), or null. */
export function loadSession(homeDir = os.homedir()): CortexSession | null {
  try {
    const data = JSON.parse(fs.readFileSync(sessionPath(homeDir), "utf8")) as Partial<CortexSession>;
    if (typeof data.access_token !== "string" || typeof data.refresh_token !== "string") return null;
    if (!data.access_token || !data.refresh_token) return null;
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: data.expires_at ?? null,
      user: data.user ?? null,
    };
  } catch {
    return null;
  }
}

export function saveSession(session: CortexSession, homeDir = os.homedir()): void {
  const data = {
    access_token: session.access_token,
    refresh_token: session.refresh_token,
    expires_at: session.expires_at ?? null,
    user: session.user ?? null,
  };
  writeSecret(sessionPath(homeDir), JSON.stringify(data, null, 2));
}

export function clearSession(homeDir = os.homedir()): void {
  try {
    fs.unlinkSync(sessionPath(homeDir));
  } catch {
    // Already gone.
  }
}

/** This computer's id, shared with Desktop (32 hex chars, created on first use), or "" on failure. */
export function getDeviceId(homeDir = os.homedir()): string {
  const file = path.join(cortexAccountDir(homeDir), "device_id");
  try {
    const existing = fs.readFileSync(file, "utf8").trim();
    if (DEVICE_ID_RE.test(existing)) return existing;
  } catch {
    // Not created yet.
  }
  try {
    const id = randomBytes(16).toString("hex");
    writeSecret(file, id);
    return id;
  } catch {
    return "";
  }
}
