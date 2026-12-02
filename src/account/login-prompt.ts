import { terminalLink } from "../utils/terminal-link";

/**
 * What to tell the user while the sign-in link is waiting for a browser.
 *
 * The old flow printed "Opening your browser" no matter what happened, because
 * the launcher result was always true, and then sat for five minutes. These
 * lines say what really happened, put the link on the clipboard so the user
 * can paste it anywhere, and always print it as a last resort.
 */

export interface LoginPromptState {
  /** A browser launcher really started. */
  opened: boolean;
  /** The link reached the clipboard. */
  copied: boolean;
  /** Wrap the link in OSC 8. Off inside the TUI, on for plain console output. */
  clickable?: boolean;
}

export function loginPromptLines(authUrl: string, state: LoginPromptState): string[] {
  const lines: string[] = [];

  lines.push(state.opened ? "Opening your browser to sign in to Cortex..." : "Could not open a browser automatically.");

  if (state.copied) {
    lines.push(
      state.opened
        ? "The sign-in link is also on your clipboard."
        : "The sign-in link is on your clipboard. Paste it into a browser to continue.",
    );
  } else if (!state.opened) {
    lines.push("Open this link in your browser to sign in to Cortex:");
  }

  // Always show the link: it is the only path that works when neither the
  // browser nor the clipboard is available.
  lines.push(`  ${terminalLink(authUrl, undefined, state.clickable)}`);
  // The TUI flushes the collected lines when it sees this prefix, so it must
  // stay last.
  lines.push("Waiting for the browser...");

  return lines;
}
