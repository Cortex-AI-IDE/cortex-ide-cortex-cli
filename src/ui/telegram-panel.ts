import type { TelegramBridgeStatus } from "../telegram/bridge";
import {
  DEFAULT_PAIRING_VALIDITY_MS,
  describePairingCode,
  isLongLived,
  PAIRING_VALIDITY_OPTIONS,
} from "../telegram/pairing";
import {
  resolveTelegramNotifySettings,
  type TelegramNotificationSettings,
  type TelegramSettings,
  telegramPromptsAllowed,
} from "../utils/settings";

/**
 * The rows of the /telegram panel, laid out like Desktop's Telegram page
 * (Status, Pairing, Prompts from Telegram, What to send, Disconnect). Pure:
 * the TUI draws these and runs the actions; toggles come back as a settings
 * patch, so the logic is testable without a terminal.
 */

export type PanelRowKind = "toggle" | "cycle" | "action" | "danger";

export interface TelegramPanelRow {
  key: string;
  section: string;
  label: string;
  value: string;
  description: string;
  kind: PanelRowKind;
  /** Greyed out (a sub-option whose parent switch is off). */
  disabled?: boolean;
}

export const QUIET_WINDOWS: ReadonlyArray<{ from: string; to: string }> = [
  { from: "22:00", to: "07:00" },
  { from: "23:00", to: "08:00" },
  { from: "21:00", to: "06:00" },
  { from: "00:00", to: "07:00" },
];

const on = (v: boolean) => (v ? "On" : "Off");

export function describeBridgeStatus(status: TelegramBridgeStatus | null, hasToken: boolean): string {
  if (!hasToken) return "No bot yet";
  const bot = status?.botUsername ? `@${status.botUsername}` : "Your bot";
  switch (status?.state) {
    case "running":
      return `${bot} · Running`;
    case "starting":
      return `${bot} · Connecting…`;
    case "conflict":
      return `${bot} · In use by another program`;
    case "bad-token":
      return "Token rejected";
    case "locked":
      return "Needs a Cortex plan";
    case "owned-elsewhere":
      return "Handled by another Cortex client";
    default:
      return `${bot} · Stopped`;
  }
}

export function buildTelegramPanelRows(
  t: TelegramSettings | undefined,
  status: TelegramBridgeStatus | null,
  now = Date.now(),
): TelegramPanelRow[] {
  const hasToken = Boolean(t?.botToken);
  const paired = t?.approvedUserIds?.length ?? 0;
  const pairing = t?.pairing && t.pairing.expiresAt > now ? t.pairing : null;
  const validMs = t?.pairingValidForMs ?? DEFAULT_PAIRING_VALIDITY_MS;
  const valid = PAIRING_VALIDITY_OPTIONS.find((o) => o.ms === validMs) ?? PAIRING_VALIDITY_OPTIONS[1];
  const n = resolveTelegramNotifySettings(t);
  const quietWindow = `${n.quietHours.from}–${n.quietHours.to}`;
  return [
    {
      key: "token",
      section: "Bot",
      label: "Bot token",
      value: hasToken ? `${describeBridgeStatus(status, true)} · ••••••` : "Not set",
      description: status?.lastError ?? "From @BotFather. Enter pastes a new one (Ctrl+V works in the token box).",
      kind: "action",
    },
    {
      key: "show-code",
      section: "Pairing",
      label: pairing ? "Pairing code" : "Show pairing code",
      value: pairing ? pairing.code : paired ? `${paired} chat${paired === 1 ? "" : "s"} paired` : "Not paired",
      description: pairing
        ? `Send /pair ${pairing.code} to ${status?.botUsername ? `@${status.botUsername}` : "your bot"}. ${describePairingCode(pairing, now)} Enter makes a new code.`
        : "Makes a code; send /pair CODE to your bot from the phone to link that chat to this computer. Note: an approved user's group messages also run turns, and replies go to the whole group — use a DM for private work.",
      kind: "action",
    },
    {
      key: "validity",
      section: "Pairing",
      label: "Code is valid for",
      value: valid.label,
      description: isLongLived(valid.ms)
        ? "Long-lived code: anyone who gets it can pair and run prompts here. Prefer a short window; Unpair closes it."
        : "After this the code stops being accepted. Pick a longer window to pair another device later.",
      kind: "cycle",
    },
    {
      key: "reusable",
      section: "Pairing",
      label: "Reusable code",
      value: on(t?.pairingReusable === true),
      description:
        "Off: used up after one pairing. On: any device that has the code can pair until it expires, so keep the window short while this is on.",
      kind: "toggle",
    },
    {
      key: "allow-prompts",
      section: "Prompts from Telegram",
      label: "Allow prompts",
      value: on(telegramPromptsAllowed(t)),
      description:
        "Plain text sent to the paired chat runs here as if you had typed it. Voice notes are transcribed first.",
      kind: "toggle",
    },
    {
      key: "notify",
      section: "What to send",
      label: "Notifications on",
      value: on(n.enabled),
      description:
        "Reports about runs you start in this terminal. Runs started from Telegram answer in the chat anyway.",
      kind: "toggle",
    },
    {
      key: "run-started",
      section: "What to send",
      label: "Run started",
      value: on(n.runStarted),
      description: "One message as a run begins.",
      kind: "toggle",
      disabled: !n.enabled,
    },
    {
      key: "run-finished",
      section: "What to send",
      label: "Run finished",
      value: on(n.runFinished),
      description: "Duration and the task when a run ends.",
      kind: "toggle",
      disabled: !n.enabled,
    },
    {
      key: "include-answer",
      section: "What to send",
      label: "  Include the answer",
      value: on(n.includeAnswer),
      description: "Append the final answer to the finished message, capped; the full answer stays in Cortex CLI.",
      kind: "toggle",
      disabled: !n.enabled || !n.runFinished,
    },
    {
      key: "run-failed",
      section: "What to send",
      label: "Run failed",
      value: on(n.runFailed),
      description: "The error message, short.",
      kind: "toggle",
      disabled: !n.enabled,
    },
    {
      key: "quiet",
      section: "What to send",
      label: "Quiet hours",
      value: on(n.quietHours.enabled),
      description: "Silence run reports between two local times. A window that crosses midnight works.",
      kind: "toggle",
      disabled: !n.enabled,
    },
    {
      key: "quiet-window",
      section: "What to send",
      label: "  Quiet window",
      value: quietWindow,
      description: "Local time on this computer. Enter cycles through common windows.",
      kind: "cycle",
      disabled: !n.enabled || !n.quietHours.enabled,
    },
    ...(status?.state === "owned-elsewhere"
      ? [
          {
            key: "take-over",
            section: "Pairing",
            label: "Take over bridge",
            value: "Take over",
            description:
              "Runs the Telegram bridge here instead. The other Cortex client notices within 15 seconds and stands down.",
            kind: "action" as const,
          },
        ]
      : []),
    {
      key: "test",
      section: "What to send",
      label: "Test message",
      value: paired ? "Send" : "Pair first",
      description: "Sends one message now to the paired chat, ignoring quiet hours and the event list.",
      kind: "action",
    },
    {
      key: "unpair",
      section: "Disconnect",
      label: "Unpair",
      value: "",
      description:
        "Forgets the paired chats and cancels any open code. The bot token is kept, so pairing again needs no pasting.",
      kind: "danger",
    },
    {
      key: "remove",
      section: "Disconnect",
      label: "Remove bot",
      value: "",
      description: "Unpairs and deletes the token from this computer. The BotFather token will be needed again.",
      kind: "danger",
    },
  ];
}

/** The settings change for a toggle or cycle row, or null for an action row. */
export function telegramPanelPatch(key: string, t: TelegramSettings | undefined): Partial<TelegramSettings> | null {
  const n = resolveTelegramNotifySettings(t);
  const notifications = (change: Partial<TelegramNotificationSettings>): Partial<TelegramSettings> => ({
    notifications: { ...t?.notifications, ...n, ...change, quietHours: { ...n.quietHours, ...change.quietHours } },
  });
  switch (key) {
    case "validity": {
      const current = t?.pairingValidForMs ?? DEFAULT_PAIRING_VALIDITY_MS;
      const i = PAIRING_VALIDITY_OPTIONS.findIndex((o) => o.ms === current);
      return { pairingValidForMs: PAIRING_VALIDITY_OPTIONS[(i + 1) % PAIRING_VALIDITY_OPTIONS.length].ms };
    }
    case "reusable":
      return { pairingReusable: t?.pairingReusable !== true };
    case "allow-prompts":
      return { allowPrompts: !telegramPromptsAllowed(t) };
    case "notify":
      return notifications({ enabled: !n.enabled });
    case "run-started":
      return notifications({ runStarted: !n.runStarted });
    case "run-finished":
      return notifications({ runFinished: !n.runFinished });
    case "include-answer":
      return notifications({ includeAnswer: !n.includeAnswer });
    case "run-failed":
      return notifications({ runFailed: !n.runFailed });
    case "quiet":
      return notifications({ quietHours: { ...n.quietHours, enabled: !n.quietHours.enabled } });
    case "quiet-window": {
      const i = QUIET_WINDOWS.findIndex((w) => w.from === n.quietHours.from && w.to === n.quietHours.to);
      const next = QUIET_WINDOWS[(i + 1) % QUIET_WINDOWS.length];
      return notifications({ quietHours: { ...n.quietHours, ...next } });
    }
    default:
      return null;
  }
}
