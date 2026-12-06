import type { SlackBridgeStatus } from "../slack/bridge";
import {
  DEFAULT_PAIRING_VALIDITY_MS,
  describePairingCode,
  isLongLived,
  PAIRING_VALIDITY_OPTIONS,
} from "../slack/pairing";
import {
  resolveSlackNotifySettings,
  type SlackSettings,
  slackPromptsAllowed,
  type TelegramNotificationSettings,
} from "../utils/settings";

/**
 * The rows of the /slack panel, laid out like Desktop's Slack page and the
 * CLI's /telegram panel: Bot, Pairing, Prompts, What to send, Disconnect.
 *
 * Pure: the TUI draws these and runs the actions; toggles come back as a
 * settings patch, so the logic is testable without a terminal.
 */

export type PanelRowKind = "toggle" | "cycle" | "action" | "danger";

export interface SlackPanelRow {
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

export function describeSlackStatus(status: SlackBridgeStatus | null, hasTokens: boolean): string {
  if (!hasTokens) return "No app yet";
  const bot = status?.botName ? `@${status.botName}` : "Cortex";
  const team = status?.team ? ` · ${status.team}` : "";
  switch (status?.state) {
    case "running":
      return `${bot} · Running${team}`;
    case "starting":
      return `${bot} · Connecting…${team}`;
    case "bad-token":
      return "Tokens rejected";
    case "locked":
      return "Needs a Cortex plan";
    case "owned-elsewhere":
      return "Handled by another Cortex client";
    default:
      return `${bot} · Stopped${team}`;
  }
}

export function buildSlackPanelRows(
  s: SlackSettings | undefined,
  status: SlackBridgeStatus | null,
  now = Date.now(),
): SlackPanelRow[] {
  const hasBot = Boolean(s?.botToken);
  const hasApp = Boolean(s?.appToken);
  const paired = s?.approvedUserIds?.length ?? 0;
  const pairing = s?.pairing && s.pairing.expiresAt > now ? s.pairing : null;
  const validMs = s?.pairingValidForMs ?? DEFAULT_PAIRING_VALIDITY_MS;
  const valid = PAIRING_VALIDITY_OPTIONS.find((o) => o.ms === validMs) ?? PAIRING_VALIDITY_OPTIONS[1];
  const n = resolveSlackNotifySettings(s);
  const quietWindow = `${n.quietHours.from}–${n.quietHours.to}`;
  return [
    {
      key: "token-bot",
      section: "App",
      label: "Bot token",
      value: hasBot ? "Set · ••••••" : "Not set",
      description:
        status?.lastError ??
        "xoxb-… from your Slack app's OAuth & Permissions page. It posts, edits, reacts and uploads.",
      kind: "action",
    },
    {
      key: "token-app",
      section: "App",
      label: "App token",
      value: hasApp ? "Set · ••••••" : "Not set",
      description: "xapp-… from Basic Information → App-Level Tokens. It only opens the Socket Mode connection.",
      kind: "action",
    },
    {
      key: "show-code",
      section: "Pairing",
      label: pairing ? "Pairing code" : "Show pairing code",
      value: pairing ? pairing.code : paired ? `${paired} user${paired === 1 ? "" : "s"} paired` : "Not paired",
      description: pairing
        ? `Send "pair ${pairing.code}" in a DM to the app. ${describePairingCode(pairing, now)} Enter makes a new code.`
        : "Makes a code; send it in a DM to the app from Slack to link that user to this computer.",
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
      value: on(s?.pairingReusable === true),
      description:
        "Off: used up after one pairing. On: any Slack user with the code can pair until it expires, so keep the window short while this is on.",
      kind: "toggle",
    },
    {
      key: "allow-prompts",
      section: "Prompts from Slack",
      label: "Allow prompts",
      value: on(slackPromptsAllowed(s)),
      description:
        "Plain text sent to the paired DM runs here as if you had typed it. Slack reserves leading /, so pair/status/help may omit it.",
      kind: "toggle",
    },
    {
      key: "voice-clips",
      section: "Prompts from Slack",
      label: "Transcribe voice clips",
      value: on(s?.audioInput?.enabled !== false),
      description:
        "An audio clip sent to the DM is downloaded with the bot token and transcribed by the Cortex server (the plan's speech-to-text), then run as a prompt. Text in the same message wins.",
      kind: "toggle",
    },
    {
      key: "notify",
      section: "What to send",
      label: "Notifications on",
      value: on(n.enabled),
      description: "Reports about runs you start in this terminal. Runs started from Slack answer in the DM anyway.",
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
            section: "App",
            label: "Take over bridge",
            value: "Take over",
            description:
              "Connects Slack here instead. The other Cortex client notices within 15 seconds and stands down.",
            kind: "action" as const,
          },
        ]
      : []),
    {
      key: "test",
      section: "What to send",
      label: "Test message",
      value: paired ? "Send" : "Pair first",
      description: "Sends one message now to the paired DMs, ignoring quiet hours and the event list.",
      kind: "action",
    },
    {
      key: "unpair",
      section: "Disconnect",
      label: "Unpair",
      value: "",
      description:
        "Forgets the paired users and cancels any open code. The tokens are kept, so pairing again needs no pasting.",
      kind: "danger",
    },
    {
      key: "remove",
      section: "Disconnect",
      label: "Remove app",
      value: "",
      description: "Unpairs and deletes both tokens from this computer. Slack will ask you to create tokens again.",
      kind: "danger",
    },
  ];
}

/** The settings change for a toggle or cycle row, or null for an action row. */
export function slackPanelPatch(key: string, s: SlackSettings | undefined): Partial<SlackSettings> | null {
  const n = resolveSlackNotifySettings(s);
  const notifications = (change: Partial<TelegramNotificationSettings>): Partial<SlackSettings> => ({
    notifications: { ...n, ...s?.notifications, ...change, quietHours: { ...n.quietHours, ...change.quietHours } },
  });
  switch (key) {
    case "validity": {
      const current = s?.pairingValidForMs ?? DEFAULT_PAIRING_VALIDITY_MS;
      const i = PAIRING_VALIDITY_OPTIONS.findIndex((o) => o.ms === current);
      return { pairingValidForMs: PAIRING_VALIDITY_OPTIONS[(i + 1) % PAIRING_VALIDITY_OPTIONS.length].ms };
    }
    case "reusable":
      return { pairingReusable: s?.pairingReusable !== true };
    case "allow-prompts":
      return { allowPrompts: !slackPromptsAllowed(s) };
    case "voice-clips":
      return { audioInput: { ...s?.audioInput, enabled: s?.audioInput?.enabled === false } };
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
