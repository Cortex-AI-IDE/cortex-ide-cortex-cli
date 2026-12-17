import type { ScrollBoxRenderable } from "@opentui/core";
import { useEffect, useRef } from "react";
import { previewLineEntries, type SkillPreview, type SkillRow, skillRowMarker } from "./skills-rows";
import { scrimColor, scrollbarStyle } from "./surfaces";
import type { Theme } from "./theme";

function centeredModalTop(height: number, panelHeight: number): number {
  return Math.max(2, Math.floor((height - panelHeight) / 2));
}

function shorten(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}\u2026` : flat;
}

/** The tail of a path carries the meaning; the head is just mount points. */
function shortenPath(fullPath: string, max: number): string {
  if (fullPath.length <= max) return fullPath;
  const parts = fullPath.split("/").filter(Boolean);
  const tail = parts.slice(-2).join("/");
  const short = `\u2026/${tail}`;
  return short.length <= max ? short : shorten(short, max);
}

function formatBytes(bytes: number): string {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

/**
 * The `/skills` picker.
 *
 * Two panes on purpose. The list stays put on the left while the highlighted
 * skill is described on the right, so reading about a skill never costs you
 * your scroll position or the search you typed. Space is the only key that
 * changes anything; `o` and `c` hand the file to the editor or the clipboard.
 */
export function SkillsModal({
  t,
  width,
  height,
  rows,
  selectedIndex,
  searchQuery,
  activeCount,
  preview,
  notice,
}: {
  t: Theme;
  width: number;
  height: number;
  rows: SkillRow[];
  selectedIndex: number;
  searchQuery: string;
  activeCount: number;
  preview: SkillPreview | null;
  notice: string | null;
}) {
  const listRef = useRef<ScrollBoxRenderable>(null);

  useEffect(() => {
    const selected = rows[selectedIndex];
    if (!selected) return;
    listRef.current?.scrollChildIntoView(`skill-${selected.slug}`);
  }, [rows, selectedIndex]);

  const selectedRow = rows[selectedIndex] ?? null;
  const listRows = Math.max(rows.length, 1);
  const panelHeight = Math.min(Math.max(listRows, 12) + 9, Math.floor(height * 0.75));
  const panelWidth = Math.max(40, Math.min(104, width - 4));
  const listWidth = Math.min(40, Math.max(26, Math.floor(panelWidth * 0.38)));
  const detailWidth = Math.max(16, panelWidth - listWidth - 1);
  // The detail pane has 2 columns of padding on each side, and padding sits
  // inside the width. Every string rendered in it must fit in what is left,
  // otherwise the text wraps and rows collide with the ones below.
  const detailInner = Math.max(8, detailWidth - 4);
  const overlayBg = scrimColor(t);
  const offCount = Math.max(0, rows.length - rows.filter((r) => r.active).length);

  return (
    <box
      position="absolute"
      left={0}
      top={0}
      width={width}
      height={height}
      alignItems="center"
      paddingTop={centeredModalTop(height, panelHeight)}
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
            <b>{"Skills"}</b>
            <span style={{ fg: t.textMuted }}>{`  ${rows.length} shown \u00b7 ${activeCount} on`}</span>
            <span style={{ fg: t.textMuted }}>{` \u00b7 ${offCount} off`}</span>
          </text>
          <text fg={t.textMuted}>{"esc"}</text>
        </box>

        <box flexGrow={1} minHeight={0} flexDirection="row" paddingTop={1}>
          {/* Left pane: search and the list. */}
          <box width={listWidth} flexDirection="column" minHeight={0}>
            <box flexShrink={0} paddingLeft={2} paddingRight={1} paddingBottom={1}>
              <text fg={t.text}>
                {searchQuery || <span style={{ fg: t.textMuted }}>{"Search name or purpose..."}</span>}
              </text>
            </box>

            <scrollbox {...scrollbarStyle(t)} ref={listRef} flexGrow={1} minHeight={0}>
              {rows.map((row, idx) => {
                const selected = idx === selectedIndex;
                // One list entry must stay exactly one terminal row. Budget the
                // description from the columns the name actually leaves behind,
                // never from a fixed number, or long names wrap and collide.
                const listInner = Math.max(8, listWidth - 3);
                const rowName = shorten(row.name, Math.max(4, listInner - 6));
                const descBudget = listInner - (6 + rowName.length + 2);
                const rowDesc = descBudget > 2 ? shorten(row.description, descBudget) : "";
                return (
                  <box
                    key={`skill-${row.slug}`}
                    id={`skill-${row.slug}`}
                    width="100%"
                    backgroundColor={selected ? t.selectedBg : undefined}
                    paddingLeft={2}
                    paddingRight={1}
                  >
                    <text fg={selected || row.active ? t.primary : t.textMuted}>
                      {`${skillRowMarker(row.active)} `}
                      <b>{rowName}</b>
                      {rowDesc ? <span style={{ fg: t.textMuted }}>{`  ${rowDesc}`}</span> : null}
                    </text>
                  </box>
                );
              })}
              {rows.length === 0 ? (
                <box paddingLeft={2} paddingRight={1}>
                  <text fg={t.textMuted}>{"No skill matches that search"}</text>
                </box>
              ) : null}
            </scrollbox>
          </box>

          {/* A hairline instead of a second panel background: the list and the
              detail are one surface, not two stacked cards. */}
          <box width={1} flexShrink={0} backgroundColor={t.border} />

          {/* Right pane: always visible, never a modal inside a modal. */}
          <box width={detailWidth} flexDirection="column" minHeight={0} paddingLeft={2} paddingRight={2}>
            {selectedRow ? (
              <>
                <box flexShrink={0}>
                  <text fg={t.primary}>
                    <b>{selectedRow.name}</b>
                  </text>
                </box>
                <box flexShrink={0} paddingTop={1}>
                  <text>
                    <span style={{ fg: selectedRow.active ? t.primary : t.textMuted }}>
                      {selectedRow.active ? "on" : "off"}
                    </span>
                    <span style={{ fg: t.textMuted }}>{`  \u00b7  ${selectedRow.scope}`}</span>
                  </text>
                </box>
                <box flexShrink={0} paddingTop={1}>
                  <text fg={t.textMuted}>{shortenPath(selectedRow.skillMdPath, detailInner)}</text>
                </box>
                <box flexShrink={0} paddingTop={1}>
                  <text fg={t.text}>{shorten(selectedRow.description, detailInner)}</text>
                </box>

                <box flexGrow={1} minHeight={0} paddingTop={1} flexDirection="column">
                  {preview ? (
                    <>
                      {previewLineEntries(preview.lines).map(({ key, line }) => (
                        <text key={key} fg={line.trim().startsWith("#") ? t.text : t.textMuted}>
                          {shorten(line, detailInner) || " "}
                        </text>
                      ))}
                      {preview.truncated ? (
                        <text fg={t.textMuted}>
                          {`\u22ef  ${preview.totalLines} lines \u00b7 ${formatBytes(preview.totalBytes)} in total`}
                        </text>
                      ) : null}
                    </>
                  ) : (
                    <text fg={t.textMuted}>{"No body to preview"}</text>
                  )}
                </box>
              </>
            ) : (
              <box flexGrow={1}>
                <text fg={t.textMuted}>{"Nothing selected"}</text>
              </box>
            )}
          </box>
        </box>

        <box flexShrink={0} paddingLeft={2} paddingRight={2} paddingTop={1}>
          <text>
            {notice ? (
              <span style={{ fg: t.accent }}>{notice}</span>
            ) : (
              <>
                <span style={{ fg: t.primary }}>{"space "}</span>
                <span style={{ fg: t.textMuted }}>{"on for every message \u00b7 "}</span>
                <span style={{ fg: t.primary }}>{"\u2303o "}</span>
                <span style={{ fg: t.textMuted }}>{"edit \u00b7 "}</span>
                <span style={{ fg: t.primary }}>{"\u2303y "}</span>
                <span style={{ fg: t.textMuted }}>{"copy path \u00b7 "}</span>
                <span style={{ fg: t.primary }}>{"\u2191\u2193 "}</span>
                <span style={{ fg: t.textMuted }}>{"move \u00b7 "}</span>
                <span style={{ fg: t.primary }}>{"esc "}</span>
                <span style={{ fg: t.textMuted }}>{"close"}</span>
              </>
            )}
          </text>
        </box>
      </box>
    </box>
  );
}
