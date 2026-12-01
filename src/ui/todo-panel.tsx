import { TextAttributes } from "@opentui/core";
import { type AskQuestion, pairAskAnswers } from "../tools/ask-user";
import { type TodoItem, todoProgress } from "../tools/todos";
import type { ToolCall } from "../types/index";
import type { Theme } from "./theme";

const MAX_ROWS = 12;

/** One-line chat record of a todo_write call: "Tasks 2/5 · Running tests". */
export function TodoUpdateLine({ t, todos }: { t: Theme; todos: TodoItem[] }) {
  const { done, total, active } = todoProgress(todos);
  const tail = active ? ` · ${active.activeForm || active.content}` : done === total ? " · all done" : "";
  return (
    <box paddingLeft={3} marginTop={1}>
      <text>
        <span style={{ fg: t.planOptionCheck }}>{"≡ "}</span>
        <span style={{ fg: t.text }}>{`Tasks ${done}/${total}`}</span>
        <span style={{ fg: t.textMuted }}>{tail}</span>
      </text>
    </box>
  );
}

/**
 * Live task list above the prompt, like Cortex Desktop's Tasks panel:
 * ✓ done (struck through), ● in progress (bold, its activeForm), ○ pending.
 */
export function TodoPanel({ t, todos }: { t: Theme; todos: TodoItem[] }) {
  const { done, total } = todoProgress(todos);
  const rows = todos.slice(0, MAX_ROWS);
  const rest = todos.length - rows.length;
  return (
    <box
      flexDirection="column"
      flexShrink={0}
      border={["left"]}
      borderColor={t.planOptionCheck}
      paddingLeft={2}
      marginBottom={1}
    >
      <text>
        <span style={{ fg: t.text }}>
          <b>{"Tasks"}</b>
        </span>
        <span style={{ fg: t.textMuted }}>{`  ${done}/${total}`}</span>
      </text>
      {rows.map((todo) => {
        if (todo.status === "completed") {
          return (
            <box key={todo.id} flexDirection="row">
              <text fg={t.planOptionCheck}>{"✓ "}</text>
              <text fg={t.textMuted} attributes={TextAttributes.STRIKETHROUGH}>
                {todo.content}
              </text>
            </box>
          );
        }
        if (todo.status === "in_progress") {
          return (
            <box key={todo.id} flexDirection="row">
              <text fg={t.selected}>{"● "}</text>
              <text fg={t.text} attributes={TextAttributes.BOLD}>
                {todo.activeForm || todo.content}
              </text>
            </box>
          );
        }
        return (
          <box key={todo.id} flexDirection="row">
            <text fg={t.textMuted}>{"○ "}</text>
            <text fg={t.textMuted}>{todo.content}</text>
          </box>
        );
      })}
      {rest > 0 ? <text fg={t.textMuted}>{`  +${rest} more`}</text> : null}
    </box>
  );
}

/** Chat record of an ask_user call: each question's header and the answer given. */
export function AskAnswersView({ t, toolCall, output }: { t: Theme; toolCall?: ToolCall; output: string }) {
  let questions: AskQuestion[] = [];
  try {
    questions = (JSON.parse(toolCall?.function.arguments ?? "{}") as { questions?: AskQuestion[] }).questions ?? [];
  } catch {
    /* malformed arguments: show the raw answer below */
  }
  const pairs = questions.length > 0 ? pairAskAnswers(questions, output) : [{ label: "Answer", answer: output }];
  return (
    <box paddingLeft={3} marginTop={1} flexDirection="column">
      <text>
        <span style={{ fg: t.planBorder }}>{"? "}</span>
        <span style={{ fg: t.text }}>{"You answered"}</span>
      </text>
      {pairs.map((p) => (
        <box key={p.label} paddingLeft={2}>
          <text>
            <span style={{ fg: t.textMuted }}>{`${p.label}: `}</span>
            <span style={{ fg: t.planOptionCheck }}>{p.answer}</span>
          </text>
        </box>
      ))}
    </box>
  );
}
