import { Markdown } from "../markdown.js";
import { THINKING_SPINNER } from "../spinners.js";
import type { Theme } from "../theme.js";
import { CortexSpinner } from "./cortex-spinner.js";

export interface BtwState {
  status: "loading" | "done" | "error";
  question: string;
  answer?: string;
  error?: string;
}

export function BtwOverlay({ state, theme: t }: { state: BtwState; theme: Theme }) {
  return (
    <box
      flexDirection="column"
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      flexShrink={0}
      backgroundColor={t.backgroundPanel}
    >
      <text>
        <span style={{ fg: t.accent }}>/btw</span>
        <span style={{ fg: t.textMuted }}>{" — "}</span>
        <span style={{ fg: t.text }}>{state.question}</span>
      </text>

      <box height={1} />

      {state.status === "loading" && (
        <text>
          <CortexSpinner {...THINKING_SPINNER} background={t.backgroundPanel} />
          <span style={{ fg: t.textMuted }}> Answering…</span>
        </text>
      )}

      {state.status === "done" && state.answer && <Markdown content={state.answer} t={t} />}

      {state.status === "error" && <text fg={t.diffRemovedFg}>{state.error || "Something went wrong."}</text>}

      {state.status !== "loading" && (
        <>
          <box height={1} />
          <text>
            <span style={{ fg: t.accent }}>esc</span>
            <span style={{ fg: t.textMuted }}> dismiss</span>
          </text>
        </>
      )}
    </box>
  );
}
