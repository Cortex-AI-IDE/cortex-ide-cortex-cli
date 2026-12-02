import type { ResolvedTelegramNotifications } from "../utils/settings";

/**
 * Run reports to the paired Telegram chat for work started in the terminal,
 * like Desktop's "What to send": one message per event, switched on per
 * event, and nothing at all during quiet hours. Turns that came from
 * Telegram already answer in the chat, so they are not reported again.
 */

export type RunEvent = "started" | "finished" | "failed";

/** The finished message carries at most this much of the answer. */
export const ANSWER_CAP = 1500;

function minutesOf(hhmm: string): number | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(hhmm.trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  return h * 60 + min;
}

/** Inside the quiet window? A window whose end is before its start crosses midnight. */
export function inQuietHours(quiet: ResolvedTelegramNotifications["quietHours"], now: Date): boolean {
  if (!quiet.enabled) return false;
  const from = minutesOf(quiet.from);
  const to = minutesOf(quiet.to);
  if (from === null || to === null || from === to) return false;
  const t = now.getHours() * 60 + now.getMinutes();
  return from < to ? t >= from && t < to : t >= from || t < to;
}

export function shouldNotify(event: RunEvent, settings: ResolvedTelegramNotifications, now = new Date()): boolean {
  if (!settings.enabled) return false;
  if (inQuietHours(settings.quietHours, now)) return false;
  if (event === "started") return settings.runStarted;
  if (event === "finished") return settings.runFinished;
  return settings.runFailed;
}

function duration(ms: number): string {
  const s = Math.max(1, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return s % 60 ? `${m}m ${s % 60}s` : `${m}m`;
}

function shorten(text: string, cap: number): string {
  const t = text.trim();
  return t.length <= cap ? t : `${t.slice(0, cap).trimEnd()}… (the full answer is in Cortex CLI)`;
}

export function formatRunMessage(
  event: RunEvent,
  info: {
    prompt: string;
    project?: string;
    elapsedMs?: number;
    answer?: string;
    error?: string;
    includeAnswer?: boolean;
  },
): string {
  const where = info.project ? ` in ${info.project}` : "";
  const task = shorten(info.prompt.replace(/\s+/g, " "), 120);
  if (event === "started") return `Run started${where}: ${task}`;
  if (event === "failed") return `Run failed${where}: ${shorten(info.error ?? "unknown error", 300)}`;
  const head = `Run finished${where}${info.elapsedMs !== undefined ? ` in ${duration(info.elapsedMs)}` : ""}: ${task}`;
  if (!info.includeAnswer || !info.answer?.trim()) return head;
  return `${head}\n\n${shorten(info.answer, ANSWER_CAP)}`;
}
