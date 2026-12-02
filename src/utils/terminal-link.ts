/**
 * OSC 8 makes a URL clickable in terminals that support it (Windows Terminal,
 * iTerm2, WezTerm, GNOME Terminal, the VS Code terminal). Terminals that do
 * not understand the sequence simply drop it and show the label, so the text
 * is still readable everywhere.
 *
 * Plain console output only: a TUI renderer decides its own styling, and a
 * screen reader would read the escape bytes as noise.
 */
export function terminalLink(url: string, label?: string, clickable = false): string {
  const text = label ?? url;
  if (!clickable) return text === url ? url : `${text} ${url}`;
  return `\u001b]8;;${url}\u001b\\${text}\u001b]8;;\u001b\\`;
}
