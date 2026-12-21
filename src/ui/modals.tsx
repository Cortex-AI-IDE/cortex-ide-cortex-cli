import type { KeyBinding, KeyEvent, ScrollBoxRenderable, TextareaRenderable } from "@opentui/core";
import os from "os";
import { useEffect, useRef } from "react";
import { getEffectiveReasoningEffort, getSupportedReasoningEfforts, normalizeModelId } from "../llm/models";
import { BROWSER_MODES, type BrowserMode, chromeStatus } from "../mcp/ai-browser";
import { getModelGroups } from "../providers/catalog";
import { parseDynamicModelId } from "../providers/dynamic";
import { PROVIDER_REGISTRY, type ProviderId } from "../providers/registry";
import type { SlackBridgeStatus } from "../slack/bridge";
import { currentPairingCode as currentSlackPairingCode } from "../slack/pairing";
import type { TelegramBridgeStatus } from "../telegram/bridge";
import { currentPairingCode } from "../telegram/pairing";
import type { ModelInfo, ReasoningEffort } from "../types/index";
import { getModelApiKey, loadUserSettings, type SandboxMode, type SandboxSettings } from "../utils/settings";
import { isShuruSandboxSupported } from "../utils/workspace-trust";
import { formatTokenCount } from "./composer";
import { pasteHandlerFor } from "./field-paste-handler";
import type { ProjectPickerRow } from "./project-picker";
import { buildSlackPanelRows, describeSlackStatus } from "./slack-panel";
import { fitText, paletteContentHeight, type SlashMenuItem, slashMenuRowLines, slashMenuRows } from "./slash-menu";
import { scrimColor, scrollbarStyle } from "./surfaces";
import { buildTelegramPanelRows, describeBridgeStatus } from "./telegram-panel";
import { THEME_OPTIONS, type Theme } from "./theme";

export interface SandboxRow {
  key: string;
  label: string;
  type: "toggle" | "text";
  placeholder?: string;
  getDisplay: (mode: SandboxMode, s: SandboxSettings) => string;
  getOptions?: () => string[];
  apply: (mode: SandboxMode, s: SandboxSettings, value: string) => { mode?: SandboxMode; settings?: SandboxSettings };
}

export const SANDBOX_ROWS: SandboxRow[] = [
  {
    key: "mode",
    label: "Mode",
    type: "toggle",
    getDisplay: (mode) => (mode === "shuru" ? "Shuru" : "Off"),
    // Shuru runs only on macOS/Apple Silicon; offering it elsewhere breaks Bash.
    getOptions: () => (isShuruSandboxSupported() ? ["Off", "Shuru"] : ["Off"]),
    apply: (_mode, _s, value) => ({ mode: value === "Shuru" ? "shuru" : "off" }),
  },
  {
    key: "allowNet",
    label: "Network",
    type: "toggle",
    getDisplay: (_m, s) => (s.allowNet ? "On" : "Off"),
    getOptions: () => ["Off", "On"],
    apply: (_m, _s, value) => ({ settings: { allowNet: value === "On" } }),
  },
  {
    key: "allowedHosts",
    label: "Allowed hosts",
    type: "text",
    placeholder: "api.openai.com, registry.npmjs.org",
    getDisplay: (_m, s) => s.allowedHosts?.join(", ") || "(unrestricted)",
    apply: (_m, _s, value) => ({
      settings: {
        allowedHosts: value
          ? value
              .split(",")
              .map((h) => h.trim())
              .filter(Boolean)
          : undefined,
      },
    }),
  },
  {
    key: "ports",
    label: "Port forwards",
    type: "text",
    placeholder: "8080:80, 8443:443",
    getDisplay: (_m, s) => s.ports?.join(", ") || "(none)",
    apply: (_m, _s, value) => ({
      settings: {
        ports: value
          ? value
              .split(",")
              .map((p) => p.trim())
              .filter(Boolean)
          : undefined,
      },
    }),
  },
  {
    key: "cpus",
    label: "CPUs",
    type: "text",
    placeholder: "e.g. 4",
    getDisplay: (_m, s) => (s.cpus ? String(s.cpus) : "(default)"),
    apply: (_m, _s, value) => ({ settings: { cpus: value ? parseInt(value, 10) || undefined : undefined } }),
  },
  {
    key: "memory",
    label: "Memory (MB)",
    type: "text",
    placeholder: "e.g. 4096",
    getDisplay: (_m, s) => (s.memory ? String(s.memory) : "(default)"),
    apply: (_m, _s, value) => ({ settings: { memory: value ? parseInt(value, 10) || undefined : undefined } }),
  },
  {
    key: "diskSize",
    label: "Disk size (MB)",
    type: "text",
    placeholder: "e.g. 8192",
    getDisplay: (_m, s) => (s.diskSize ? String(s.diskSize) : "(default)"),
    apply: (_m, _s, value) => ({ settings: { diskSize: value ? parseInt(value, 10) || undefined : undefined } }),
  },
  {
    key: "from",
    label: "Checkpoint",
    type: "text",
    placeholder: "checkpoint name",
    getDisplay: (_m, s) => s.from || "(none)",
    apply: (_m, _s, value) => ({ settings: { from: value || undefined } }),
  },
];

export function getSandboxVisibleRows(mode: SandboxMode): SandboxRow[] {
  return mode === "shuru" ? SANDBOX_ROWS : SANDBOX_ROWS.slice(0, 1);
}

export const RECAP_OPTIONS = ["Off", "On"] as const;

export function formatRecapsEnabled(enabled: boolean): (typeof RECAP_OPTIONS)[number] {
  return enabled ? "On" : "Off";
}

export const TEXTAREA_KEYBINDINGS: KeyBinding[] = [
  { name: "return", action: "submit" },
  { name: "return", shift: true, action: "newline" },
];

/* ── Slash Menu ──────────────────────────────────────────────── */

export function bottomAlignedModalTop(height: number, panelHeight: number): number {
  return Math.max(2, Math.floor((height - panelHeight) / 2));
}

/* ── Update Modal ────────────────────────────────────────────── */

export function SlashMenuModal({
  t,
  selectedIndex,
  width,
  height,
  searchQuery,
  filteredItems,
}: {
  t: Theme;
  selectedIndex: number;
  width: number;
  height: number;
  searchQuery: string;
  filteredItems: SlashMenuItem[];
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const item = filteredItems[selectedIndex];
    if (!item) return;
    // The first command of a section brings its heading into view too.
    const previous = filteredItems[selectedIndex - 1];
    if (!searchQuery && item.group && previous?.group !== item.group) {
      listRef.current?.scrollChildIntoView(`slash-heading-${item.group}`);
    }
    listRef.current?.scrollChildIntoView(`slash-${item.id}`);
  }, [selectedIndex, filteredItems, searchQuery]);

  const rows = slashMenuRows(filteredItems, searchQuery);
  const contentHeight = paletteContentHeight(slashMenuRowLines(rows));
  const maxH = Math.floor(height * 0.6);
  const panelHeight = Math.min(contentHeight, maxH);
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  // One command is one terminal line. Split the inner width into a fixed label
  // column plus the remainder for the description, and cut both here, so a long
  // skill name can never wrap and print over the row underneath it.
  const panelWidth = Math.min(78, width - 8);
  const innerWidth = Math.max(16, panelWidth - 4);
  const labelWidth = Math.min(34, Math.max(9, Math.floor(innerWidth * 0.48)));
  const descWidth = Math.max(0, innerWidth - labelWidth - 1);
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Commands"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          <text fg={t.text}>{searchQuery || <span style={{ fg: t.textMuted }}>{"Search..."}</span>}</text>
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0}>
          {rows.map((row) => {
            if (row.kind === "heading") {
              return (
                <box
                  key={`heading-${row.label}`}
                  id={`slash-heading-${row.label}`}
                  marginTop={row.first ? 0 : 1}
                  paddingLeft={2}
                  flexShrink={0}
                >
                  <text fg={t.textMuted}>{row.label}</text>
                </box>
              );
            }
            const { item, index: idx } = row;
            const isSelected = idx === selectedIndex;
            // Fit both columns before rendering. An untruncated label used to
            // wrap onto a second line and the description onto four, so rows
            // overlapped and the list read as garbage.
            const label = fitText(`/${item.label}`, labelWidth);
            const description = descWidth > 0 ? fitText(item.description, descWidth) : "";
            return (
              <box
                key={item.id}
                id={`slash-${item.id}`}
                backgroundColor={isSelected ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                flexShrink={0}
                flexDirection="row"
              >
                <box width={labelWidth} flexShrink={0}>
                  <text fg={isSelected ? t.selected : t.text}>{label}</text>
                </box>
                <box width={descWidth + 1} flexShrink={0} paddingLeft={1}>
                  <text fg={t.textMuted}>{description}</text>
                </box>
              </box>
            );
          })}
          {filteredItems.length === 0 && (
            <box paddingLeft={2}>
              <text fg={t.textMuted}>{"No commands match your search"}</text>
            </box>
          )}
        </scrollbox>
      </box>
    </box>
  );
}

export function ConnectModal({
  t,
  width,
  height,
  selectedIndex,
  channels,
}: {
  t: Theme;
  width: number;
  height: number;
  selectedIndex: number;
  channels: { id: string; label: string; description: string }[];
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const ch = channels[selectedIndex];
    if (ch) listRef.current?.scrollChildIntoView(`connect-${ch.id}`);
  }, [selectedIndex, channels]);

  const panelHeight = Math.min(channels.length + 9, Math.floor(height * 0.5));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(56, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Connect"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          <text fg={t.textMuted}>{"Choose a channel"}</text>
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0}>
          {channels.map((ch, idx) => (
            <box
              key={ch.id}
              id={`connect-${ch.id}`}
              backgroundColor={idx === selectedIndex ? t.selectedBg : undefined}
              paddingLeft={2}
              paddingRight={2}
            >
              <box flexDirection="row" justifyContent="space-between">
                <text fg={idx === selectedIndex ? t.selected : t.text}>{ch.label}</text>
                <text fg={t.textMuted}>{ch.description}</text>
              </box>
            </box>
          ))}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={2} paddingBottom={1}>
          <text>
            <span style={{ fg: t.primary }}>{"enter "}</span>
            <span style={{ fg: t.textMuted }}>{"select  ·  "}</span>
            <span style={{ fg: t.primary }}>{"↑↓ "}</span>
            <span style={{ fg: t.textMuted }}>{"navigate  ·  "}</span>
            <span style={{ fg: t.primary }}>{"esc "}</span>
            <span style={{ fg: t.textMuted }}>{"close"}</span>
          </text>
        </box>
      </box>
    </box>
  );
}

export function TelegramTokenModal({
  t,
  width,
  height,
  inputRef,
  error,
  onSubmit,
}: {
  t: Theme;
  width: number;
  height: number;
  inputRef: React.RefObject<TextareaRenderable | null>;
  error: string | null;
  onSubmit: () => void;
}) {
  const overlayBg = scrimColor(t);
  const panelWidth = Math.min(68, width - 6);
  const panelHeight = 14;
  const top = bottomAlignedModalTop(height, panelHeight);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Telegram bot token"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.text}>
            {"From @BotFather: /newbot, then paste the token here. Stored in ~/.cortex/cli/user-settings.json."}
          </text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <box backgroundColor={t.backgroundElement} paddingLeft={1} paddingRight={1} width="100%">
            <textarea
              ref={inputRef}
              onPaste={pasteHandlerFor(inputRef, true)}
              focused={true}
              placeholder="123456:ABC..."
              textColor={t.text}
              backgroundColor={t.backgroundElement}
              placeholderColor={t.textMuted}
              minHeight={1}
              maxHeight={3}
              wrapMode="word"
              keyBindings={TEXTAREA_KEYBINDINGS}
              onSubmit={onSubmit as unknown as () => void}
            />
          </box>
        </box>
        <box flexGrow={1} minHeight={0} />
        <box paddingLeft={2} paddingRight={2} paddingTop={2} paddingBottom={1}>
          {error ? (
            <text fg={t.diffRemovedFg}>{error}</text>
          ) : (
            <text>
              <span style={{ fg: t.primary }}>{"enter "}</span>
              <span style={{ fg: t.textMuted }}>{"save token  ·  "}</span>
              <span style={{ fg: t.primary }}>{"esc "}</span>
              <span style={{ fg: t.textMuted }}>{"close"}</span>
            </text>
          )}
        </box>
      </box>
    </box>
  );
}

/**
 * /telegram: Desktop's Telegram page as a terminal panel. Sections and rows
 * come from ui/telegram-panel.ts; ↑↓ moves, Enter toggles or acts.
 */
export function TelegramPanel({
  t,
  width,
  height,
  status,
  index,
  note,
}: {
  t: Theme;
  width: number;
  height: number;
  status: TelegramBridgeStatus | null;
  index: number;
  note: string | null;
}) {
  const telegram = loadUserSettings().telegram;
  const rows = buildTelegramPanelRows(telegram, status);
  const selected = rows[index];
  const panelWidth = Math.min(78, width - 4);
  const valueWidth = 30;
  const pairing = currentPairingCode();
  const panelHeight = Math.min(height - 2, rows.length + 13 + (pairing ? 2 : 0));
  const top = bottomAlignedModalTop(height, panelHeight);
  let lastSection = "";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={scrimColor(t)}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Telegram"}</b>
          </text>
          <text fg={t.textMuted}>{describeBridgeStatus(status, Boolean(telegram?.botToken))}</text>
        </box>
        {pairing ? (
          <box paddingLeft={2} paddingRight={2} paddingTop={1} flexDirection="column" flexShrink={0}>
            <text>
              <span style={{ fg: t.textMuted }}>{"Send "}</span>
              <span style={{ fg: t.primary }}>
                <b>{`/pair ${pairing.code}`}</b>
              </span>
              <span
                style={{ fg: t.textMuted }}
              >{` to ${status?.botUsername ? `@${status.botUsername}` : "your bot"} from your phone.`}</span>
            </text>
          </box>
        ) : null}
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} flexGrow={1} minHeight={0}>
          {rows.map((row, i) => {
            const header = row.section !== lastSection ? row.section : null;
            lastSection = row.section;
            const isSel = i === index;
            const fg = row.disabled ? t.textDim : row.kind === "danger" ? t.diffRemovedFg : t.text;
            const valueFg = row.value === "On" ? t.planOptionCheck : t.textMuted;
            return (
              <box key={row.key} flexDirection="column" flexShrink={0}>
                {header ? <text fg={t.textMuted}>{header.toUpperCase()}</text> : null}
                <box flexDirection="row" backgroundColor={isSel ? t.selectedBg : undefined} paddingLeft={1}>
                  <text fg={isSel ? t.selected : fg}>{row.label}</text>
                  <box flexGrow={1} />
                  <text fg={row.disabled ? t.textDim : valueFg}>{row.value.slice(0, valueWidth)}</text>
                  <text> </text>
                </box>
              </box>
            );
          })}
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1} flexShrink={0} flexDirection="column">
          <text fg={note ? t.planBorder : t.textMuted}>{note ?? selected?.description ?? ""}</text>
          <text>
            <span style={{ fg: t.primary }}>{"↑↓ "}</span>
            <span style={{ fg: t.textMuted }}>{"move  ·  "}</span>
            <span style={{ fg: t.primary }}>{"enter "}</span>
            <span style={{ fg: t.textMuted }}>{"change  ·  "}</span>
            <span style={{ fg: t.primary }}>{"esc "}</span>
            <span style={{ fg: t.textMuted }}>{"close"}</span>
          </text>
        </box>
      </box>
    </box>
  );
}

export function SlackTokenModal({
  t,
  width,
  height,
  field,
  inputRef,
  error,
  onSubmit,
}: {
  t: Theme;
  width: number;
  height: number;
  field: "bot" | "app";
  inputRef: React.RefObject<TextareaRenderable | null>;
  error: string | null;
  onSubmit: () => void;
}) {
  const overlayBg = scrimColor(t);
  const panelWidth = Math.min(68, width - 6);
  const panelHeight = 14;
  const top = bottomAlignedModalTop(height, panelHeight);
  const bot = field === "bot";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{bot ? "Slack bot token" : "Slack app token"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.text}>
            {bot
              ? "xoxb-… from OAuth & Permissions. Stored in ~/.cortex/cli/user-settings.json."
              : "xapp-… from Basic Information → App-Level Tokens (connections:write)."}
          </text>
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1}>
          <box backgroundColor={t.backgroundElement} paddingLeft={1} paddingRight={1} width="100%">
            <textarea
              ref={inputRef}
              onPaste={pasteHandlerFor(inputRef, true)}
              focused={true}
              placeholder={bot ? "xoxb-..." : "xapp-..."}
              textColor={t.text}
              backgroundColor={t.backgroundElement}
              placeholderColor={t.textMuted}
              minHeight={1}
              maxHeight={3}
              wrapMode="word"
              keyBindings={TEXTAREA_KEYBINDINGS}
              onSubmit={onSubmit as unknown as () => void}
            />
          </box>
        </box>
        <box flexGrow={1} minHeight={0} />
        <box paddingLeft={2} paddingRight={2} paddingTop={2} paddingBottom={1} flexShrink={0}>
          {error ? (
            <text fg={t.diffRemovedFg}>{error}</text>
          ) : (
            <text>
              <span style={{ fg: t.primary }}>{"enter "}</span>
              <span style={{ fg: t.textMuted }}>{"save token  ·  "}</span>
              <span style={{ fg: t.primary }}>{"ctrl+v "}</span>
              <span style={{ fg: t.textMuted }}>{"paste  ·  "}</span>
              <span style={{ fg: t.primary }}>{"esc "}</span>
              <span style={{ fg: t.textMuted }}>{"close"}</span>
            </text>
          )}
        </box>
      </box>
    </box>
  );
}

export function SlackPanel({
  t,
  width,
  height,
  status,
  index,
  note,
}: {
  t: Theme;
  width: number;
  height: number;
  status: SlackBridgeStatus | null;
  index: number;
  note: string | null;
}) {
  const slack = loadUserSettings().slack;
  const rows = buildSlackPanelRows(slack, status);
  const selected = rows[index];
  const panelWidth = Math.min(80, width - 4);
  const valueWidth = 30;
  const pairing = currentSlackPairingCode();
  const panelHeight = Math.min(height - 2, rows.length + 13 + (pairing ? 2 : 0));
  const top = bottomAlignedModalTop(height, panelHeight);
  let lastSection = "";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={scrimColor(t)}
    >
      <box
        width={panelWidth}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Slack"}</b>
          </text>
          <text fg={t.textMuted}>{describeSlackStatus(status, Boolean(slack?.botToken && slack?.appToken))}</text>
        </box>
        {pairing ? (
          <box paddingLeft={2} paddingRight={2} paddingTop={1} flexDirection="column" flexShrink={0}>
            <text>
              <span style={{ fg: t.textMuted }}>{"Send "}</span>
              <span style={{ fg: t.primary }}>
                <b>{`pair ${pairing.code}`}</b>
              </span>
              <span style={{ fg: t.textMuted }}>{" in a DM to the app."}</span>
            </text>
          </box>
        ) : null}
        <box flexDirection="column" paddingLeft={2} paddingRight={2} paddingTop={1} flexGrow={1} minHeight={0}>
          {rows.map((row, i) => {
            const header = row.section !== lastSection ? row.section : null;
            lastSection = row.section;
            const isSel = i === index;
            const fg = row.disabled ? t.textDim : row.kind === "danger" ? t.diffRemovedFg : t.text;
            const valueFg = row.value === "On" ? t.planOptionCheck : t.textMuted;
            return (
              <box key={row.key} flexDirection="column" flexShrink={0}>
                {header ? <text fg={t.textMuted}>{header.toUpperCase()}</text> : null}
                <box flexDirection="row" backgroundColor={isSel ? t.selectedBg : undefined} paddingLeft={1}>
                  <text fg={isSel ? t.selected : fg}>{row.label}</text>
                  <box flexGrow={1} />
                  <text fg={row.disabled ? t.textDim : valueFg}>{row.value.slice(0, valueWidth)}</text>
                  <text> </text>
                </box>
              </box>
            );
          })}
        </box>
        <box paddingLeft={2} paddingRight={2} paddingTop={1} flexShrink={0} flexDirection="column">
          <text fg={note ? t.planBorder : t.textMuted}>{note ?? selected?.description ?? ""}</text>
          <text>
            <span style={{ fg: t.primary }}>{"↑↓ "}</span>
            <span style={{ fg: t.textMuted }}>{"move  ·  "}</span>
            <span style={{ fg: t.primary }}>{"enter "}</span>
            <span style={{ fg: t.textMuted }}>{"change  ·  "}</span>
            <span style={{ fg: t.primary }}>{"esc "}</span>
            <span style={{ fg: t.textMuted }}>{"close"}</span>
          </text>
        </box>
      </box>
    </box>
  );
}

/* ── Model Picker ────────────────────────────────────────────── */

interface PickerEntry {
  model: ModelInfo;
  provider: ProviderId;
  group: string;
  needsKey: boolean;
}

/** Flatten the catalog's groups into picker rows (catalogVersion only forces a re-read). */
export function buildPickerEntries(_catalogVersion: number): PickerEntry[] {
  const keyed = new Map<string, boolean>();
  // Server-defined providers keep one key per provider, so look keys up per model there.
  const hasKey = (p: ProviderId, modelId: string) => {
    const cacheKey = p === "dynamic" ? (parseDynamicModelId(modelId)?.[0] ?? modelId) : p;
    if (!keyed.has(cacheKey)) keyed.set(cacheKey, Boolean(getModelApiKey(p, modelId)));
    return keyed.get(cacheKey) as boolean;
  };
  return getModelGroups().flatMap((g) =>
    g.models.map((model) => ({ model, provider: g.provider, group: g.label, needsKey: !hasKey(g.provider, model.id) })),
  );
}

/** Every word must match the model's name, id, group or provider, so "radox kimi" finds Kimi under Radox AI. */
export function filterPickerEntries(entries: PickerEntry[], query: string): PickerEntry[] {
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return entries;
  return entries.filter((e) => {
    const haystack = `${e.model.name} ${e.model.id} ${e.group} ${PROVIDER_REGISTRY[e.provider].label}`.toLowerCase();
    return terms.every((term) => haystack.includes(term));
  });
}

export function ModelPickerModal({
  t,
  currentModel,
  selectedIndex,
  width,
  height,
  searchQuery,
  entries,
  reasoningEffortByModel,
}: {
  t: Theme;
  currentModel: string;
  selectedIndex: number;
  width: number;
  height: number;
  searchQuery: string;
  entries: PickerEntry[];
  reasoningEffortByModel: Record<string, ReasoningEffort>;
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const e = entries[selectedIndex];
    if (e) listRef.current?.scrollChildIntoView(`model-${e.provider}-${e.model.id}`);
  }, [selectedIndex, entries]);

  const groupCount = new Set(entries.map((e) => `${e.provider}:${e.group}`)).size;
  const selected = entries[selectedIndex];
  const selectedSupportsReasoning = !!selected && getSupportedReasoningEfforts(selected.model.id).length > 0;
  const contentHeight = paletteContentHeight(entries.length + groupCount);
  const maxH = Math.floor(height * 0.7);
  const panelHeight = Math.min(contentHeight, maxH);
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  let lastGroup = "";
  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(72, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Select model"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1} paddingBottom={1}>
          <text fg={t.text}>
            {searchQuery || <span style={{ fg: t.textMuted }}>{"Search models or providers..."}</span>}
          </text>
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0}>
          {entries.map((e, idx) => {
            const isSelected = idx === selectedIndex;
            const current = e.model.id === currentModel;
            const groupKey = `${e.provider}:${e.group}`;
            const header = groupKey !== lastGroup;
            lastGroup = groupKey;
            const supportedReasoningEfforts = getSupportedReasoningEfforts(e.model.id);
            const reasoningEffort =
              getEffectiveReasoningEffort(e.model.id, reasoningEffortByModel[normalizeModelId(e.model.id)]) ?? "auto";
            const right = e.needsKey
              ? "needs key"
              : supportedReasoningEfforts.length > 0
                ? `[${reasoningEffort}]`
                : formatTokenCount(e.model.contextWindow);
            return (
              <box key={`${e.provider}-${e.model.id}`} flexDirection="column" width="100%">
                {header ? (
                  <box paddingLeft={2} paddingTop={idx === 0 ? 0 : 1}>
                    <text fg={t.textMuted}>{e.group}</text>
                  </box>
                ) : null}
                <box
                  id={`model-${e.provider}-${e.model.id}`}
                  backgroundColor={isSelected ? t.selectedBg : undefined}
                  paddingLeft={4}
                  paddingRight={2}
                  width="100%"
                  flexDirection="row"
                  justifyContent="space-between"
                >
                  <text fg={current ? t.accent : e.needsKey ? t.textMuted : isSelected ? t.selected : t.text}>
                    {e.model.name}
                  </text>
                  <text fg={isSelected ? t.primary : t.textDim}>{right}</text>
                </box>
              </box>
            );
          })}
          {entries.length === 0 && (
            <box paddingLeft={2}>
              <text fg={t.textMuted}>{"No models match your search"}</text>
            </box>
          )}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>
            {selected?.needsKey
              ? `enter add ${PROVIDER_REGISTRY[selected.provider].label} key  esc close`
              : selectedSupportsReasoning
                ? "left/right reasoning  enter select  esc close"
                : "enter select  esc close"}
          </text>
        </box>
      </box>
    </box>
  );
}

export function SandboxPickerModal({
  t,
  currentMode,
  settings,
  focusIndex,
  editing,
  editBuffer,
  width,
  height,
}: {
  t: Theme;
  currentMode: SandboxMode;
  settings: SandboxSettings;
  focusIndex: number;
  editing: string | null;
  editBuffer: string;
  width: number;
  height: number;
}) {
  const visibleRows = getSandboxVisibleRows(currentMode);
  const panelHeight = Math.min(visibleRows.length + 6, Math.floor(height * 0.6));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(64, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Sandbox settings"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <scrollbox {...scrollbarStyle(t)} flexGrow={1} minHeight={0}>
          {visibleRows.map((row, idx) => {
            const focused = idx === focusIndex;
            const isEditing = editing === row.key;
            const display = row.getDisplay(currentMode, settings);
            return (
              <box
                key={row.key}
                backgroundColor={focused ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                width="100%"
              >
                <box width="100%" flexDirection="row" justifyContent="space-between">
                  <text fg={focused ? t.selected : t.text}>{row.label}</text>
                  {isEditing ? (
                    <text fg={t.accent}>
                      {editBuffer || row.placeholder || ""}
                      {"_"}
                    </text>
                  ) : row.type === "toggle" ? (
                    <text fg={focused ? t.primary : t.textMuted}>
                      {"< "}
                      {display}
                      {" >"}
                    </text>
                  ) : (
                    <text fg={focused ? t.primary : t.textMuted}>{display}</text>
                  )}
                </box>
              </box>
            );
          })}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>
            {editing
              ? "type value  enter confirm  esc cancel"
              : "arrows navigate  left/right toggle  enter edit  esc close"}
          </text>
        </box>
      </box>
    </box>
  );
}

export function RecapPickerModal({
  t,
  enabled,
  width,
  height,
}: {
  t: Theme;
  enabled: boolean;
  width: number;
  height: number;
}) {
  const panelHeight = Math.min(7, Math.floor(height * 0.6));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);
  const display = formatRecapsEnabled(enabled);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(64, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Recap settings"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexGrow={1} minHeight={0}>
          <box backgroundColor={t.selectedBg} paddingLeft={2} paddingRight={2} width="100%">
            <box width="100%" flexDirection="row" justifyContent="space-between">
              <text fg={t.selected}>{"Recaps"}</text>
              <text fg={t.primary}>
                {"< "}
                {display}
                {" >"}
              </text>
            </box>
          </box>
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"left/right toggle  enter cycle  esc close"}</text>
        </box>
      </box>
    </box>
  );
}

const BROWSER_MODE_LABELS: Record<BrowserMode, string> = {
  own: "My Chrome (signed in)",
  separate: "Separate test browser",
};

const BROWSER_MODE_HINTS: Record<BrowserMode, string> = {
  own: "Attaches to the Chrome you are already signed into.",
  separate: "Opens its own empty browser, with no sign-ins.",
};

export function BrowserPickerModal({
  t,
  mode,
  index,
  width,
  height,
}: {
  t: Theme;
  mode: BrowserMode;
  index: number;
  width: number;
  height: number;
}) {
  const status = chromeStatus();
  const highlighted = BROWSER_MODES[index] ?? mode;
  const needsSetup = highlighted === "own" && !status.debugging;
  const panelHeight = Math.min(needsSetup ? 10 : 8, Math.floor(height * 0.6));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(68, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Browser for AI"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} flexDirection="column" paddingTop={1}>
          {BROWSER_MODES.map((option, optionIndex) => {
            const selected = option === mode;
            const active = optionIndex === index;
            return (
              <box
                key={option}
                backgroundColor={active ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                width="100%"
              >
                <box width="100%" flexDirection="row" justifyContent="space-between">
                  <text fg={active ? t.selected : t.textMuted}>
                    {active ? "> " : "  "}
                    {BROWSER_MODE_LABELS[option]}
                  </text>
                  {selected ? <text fg={t.primary}>{"selected"}</text> : null}
                </box>
              </box>
            );
          })}
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{BROWSER_MODE_HINTS[highlighted]}</text>
        </box>
        {needsSetup ? (
          <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
            <text fg={t.textMuted}>
              {"Remote debugging is off: open "}
              <b>{status.setupUrl}</b>
              {" in Chrome and allow it."}
            </text>
          </box>
        ) : null}
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"up/down select  enter save  esc close"}</text>
        </box>
      </box>
    </box>
  );
}

type ThemePickerRow = { kind: "header"; label: string } | { kind: "option"; index: number; label: string; id: string };

function buildThemePickerRows(): ThemePickerRow[] {
  const rows: ThemePickerRow[] = [];
  THEME_OPTIONS.forEach((option, index) => {
    if (option.group === "accessibility" && THEME_OPTIONS[index - 1]?.group !== "accessibility") {
      rows.push({ kind: "header", label: "Accessibility" });
    }
    rows.push({ kind: "option", index, label: option.label, id: option.id });
  });
  return rows;
}

const THEME_PICKER_ROWS = buildThemePickerRows();

export function ThemePickerModal({
  t,
  selectedIndex,
  currentId,
  width,
  height,
}: {
  t: Theme;
  selectedIndex: number;
  currentId: string;
  width: number;
  height: number;
}) {
  // Title, footer and padding take 6 rows; the list scrolls to keep the highlight visible.
  const panelHeight = Math.min(THEME_PICKER_ROWS.length + 6, Math.max(8, height - 4));
  const visibleRows = Math.max(1, panelHeight - 6);
  const selectedRow = THEME_PICKER_ROWS.findIndex((row) => row.kind === "option" && row.index === selectedIndex);
  const start = Math.min(
    Math.max(0, selectedRow - Math.floor(visibleRows / 2)),
    Math.max(0, THEME_PICKER_ROWS.length - visibleRows),
  );
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(56, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Color theme"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexGrow={1} minHeight={0} flexDirection="column" paddingTop={1}>
          {THEME_PICKER_ROWS.slice(start, start + visibleRows).map((row) => {
            if (row.kind === "header") {
              return (
                <box key={`h-${row.label}`} paddingLeft={2}>
                  <text fg={t.text}>
                    <b>{row.label}</b>
                  </text>
                </box>
              );
            }
            const isSelected = row.index === selectedIndex;
            const isCurrent = row.id === currentId;
            return (
              <box
                key={row.id}
                flexDirection="row"
                justifyContent="space-between"
                backgroundColor={isSelected ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
              >
                <text fg={isSelected ? t.selected : t.text}>{row.label}</text>
                {isCurrent ? <text fg={t.accent}>{"current"}</text> : null}
              </box>
            );
          })}
        </box>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"up/down preview  enter apply  esc cancel"}</text>
        </box>
      </box>
    </box>
  );
}

export function ProjectPickerModal({
  t,
  rows,
  query,
  selectedIndex,
  currentPath,
  width,
  height,
}: {
  t: Theme;
  rows: ProjectPickerRow[];
  query: string;
  selectedIndex: number;
  currentPath: string;
  width: number;
  height: number;
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);
  useEffect(() => {
    const row = rows[selectedIndex];
    if (row) listRef.current?.scrollChildIntoView(`project-${row.path}`);
  }, [selectedIndex, rows]);

  const rowCount = Math.max(rows.length, 1);
  // Title + query line + hint on top of the list rows.
  const panelHeight = Math.min(rowCount + 8, Math.floor(height * 0.7));
  const top = bottomAlignedModalTop(height, panelHeight);
  const overlayBg = scrimColor(t);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={top}
      backgroundColor={overlayBg}
    >
      <box
        width={Math.min(72, width - 6)}
        height={panelHeight}
        backgroundColor={t.backgroundPanel}
        paddingTop={1}
        paddingBottom={1}
        flexDirection="column"
      >
        <box flexShrink={0} flexDirection="row" justifyContent="space-between" paddingLeft={2} paddingRight={2}>
          <text fg={t.primary}>
            <b>{"Switch project"}</b>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>
        <box flexShrink={0} flexDirection="row" paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"> "}</text>
          {query ? (
            <>
              <text fg={t.text}>{query}</text>
              <text fg={t.accent}>{"█"}</text>
            </>
          ) : (
            <text fg={t.textDim}>{"type or paste a path to open any folder"}</text>
          )}
        </box>
        <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0} paddingTop={1}>
          {rows.map((row, idx) => {
            const isSelected = idx === selectedIndex;
            const shortPath = row.path.replace(os.homedir(), "~");
            const displayPath = shortPath.length > 36 ? `…${shortPath.slice(-35)}` : shortPath;
            const isCurrent = !row.typed && row.path === currentPath;
            return (
              <box
                key={`project-${row.path}`}
                id={`project-${row.path}`}
                backgroundColor={isSelected ? t.selectedBg : undefined}
                paddingLeft={2}
                paddingRight={2}
                width="100%"
                flexDirection="row"
                justifyContent="space-between"
              >
                {row.typed ? (
                  <>
                    <text fg={isSelected ? t.selected : t.accent}>{`+ ${displayPath}`}</text>
                    <text fg={t.textDim}>{"open folder"}</text>
                  </>
                ) : (
                  <>
                    <text fg={isCurrent ? t.accent : isSelected ? t.selected : t.text}>
                      {row.name}
                      {isCurrent ? " (current)" : ""}
                    </text>
                    <text fg={t.textDim}>{displayPath}</text>
                  </>
                )}
              </box>
            );
          })}
          {rows.length === 0 && (
            <box paddingLeft={2}>
              <text fg={t.textMuted}>{"No matching projects — type a full path"}</text>
            </box>
          )}
        </scrollbox>
        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text fg={t.textMuted}>{"enter switch  esc close  ·  ctrl+v paste"}</text>
        </box>
      </box>
    </box>
  );
}

export function isEscapeKey(key: KeyEvent): boolean {
  return (
    key.name === "escape" ||
    key.code === "Escape" ||
    key.baseCode === 27 ||
    key.sequence === "\u001b" ||
    key.raw === "\u001b"
  );
}

export function sanitizeContent(raw: string): string {
  let s = raw.replace(/^[\s\n]*assistant:\s*/gi, "");
  s = s.replace(/\{"success"\s*:\s*(true|false)\s*,\s*"output"\s*:\s*"[\s\S]*$/m, "");
  return s.trim();
}
/** Keep the end of a path, which names the folder: "…/projects/my-app". */
export function shortenPathStart(p: string, max: number): string {
  if (max < 8 || p.length <= max) return p.length <= Math.max(max, 8) ? p : `…${p.slice(-7)}`;
  return `…${p.slice(-(max - 1))}`;
}
