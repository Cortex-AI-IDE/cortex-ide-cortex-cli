import type { AskQuestion } from "../tools/ask-user";
import type { Plan, PlanQuestion } from "../types/index";
import type { Theme } from "./theme";

export type PlanAnswers = Record<string, string | string[]>;

/* ── Plan Steps (inline in chat) ───────────────────────────── */

interface PlanViewProps {
  plan: Plan;
  t: Theme;
}

export function PlanView({ plan, t }: PlanViewProps) {
  return (
    <box paddingLeft={3} marginTop={1} flexShrink={0} flexDirection="column">
      <box marginBottom={1}>
        <text>
          <span style={{ fg: t.planTitle }}>
            <b>
              {"◆ "}
              {plan.title}
            </b>
          </span>
        </text>
      </box>
      <box paddingLeft={2} marginBottom={1}>
        <text fg={t.textMuted}>{plan.summary}</text>
      </box>
      {plan.steps.map((step, i) => (
        <box key={`step-${step.title}`} paddingLeft={2} marginBottom={0} flexDirection="column">
          <text>
            <span style={{ fg: t.planStepNum }}>{`${i + 1}. `}</span>
            <span style={{ fg: t.planStepTitle }}>
              <b>{step.title}</b>
            </span>
          </text>
          <box paddingLeft={3}>
            <text fg={t.planStepDesc}>{step.description}</text>
          </box>
          {step.filePaths && step.filePaths.length > 0 && (
            <box paddingLeft={3}>
              <text>
                {step.filePaths.map((fp, j) => (
                  <span key={fp} style={{ fg: t.planStepFile }}>
                    {j > 0 ? ", " : ""}
                    {fp}
                  </span>
                ))}
              </text>
            </box>
          )}
        </box>
      ))}
    </box>
  );
}

/* ── Plan Questions Panel (OpenCode-style tabbed inline) ──── */

const SPLIT = {
  topLeft: "",
  bottomLeft: "",
  vertical: "┃",
  topRight: "",
  bottomRight: "",
  horizontal: " ",
  bottomT: "",
  topT: "",
  cross: "",
  leftT: "",
  rightT: "",
};

export interface PlanQuestionsState {
  tab: number;
  selected: number;
  answers: PlanAnswers;
  customInputs: Record<string, string>;
  editing: boolean;
}

export function initialPlanQuestionsState(): PlanQuestionsState {
  return {
    tab: 0,
    selected: 0,
    answers: {},
    customInputs: {},
    editing: false,
  };
}

interface PlanQuestionsPanelProps {
  t: Theme;
  questions: PlanQuestion[];
  state: PlanQuestionsState;
}

export function PlanQuestionsPanel({ t, questions, state }: PlanQuestionsPanelProps) {
  const isSingle = questions.length === 1 && questions[0]?.type !== "multiselect";
  const isSendStep = !isSingle && state.tab === questions.length;
  const q = questions[state.tab];
  const isLastQuestion = state.tab === questions.length - 1;

  return (
    <box
      flexDirection="column"
      border={["left"]}
      customBorderChars={SPLIT}
      borderColor={t.planBorder}
      marginTop={1}
      paddingLeft={2}
      paddingRight={2}
      paddingTop={1}
      paddingBottom={1}
      backgroundColor={t.backgroundPanel}
    >
      {/* Where you are: "Question 1 of 2" and a step per question, then Send */}
      {!isSingle && (
        <box flexDirection="column" marginBottom={1} flexShrink={0}>
          <text fg={t.textMuted}>
            {isSendStep ? "Ready to send" : `Question ${state.tab + 1} of ${questions.length}`}
          </text>
          <box flexDirection="row" gap={2} flexShrink={0}>
            {questions.map((question, i) => {
              const isActive = i === state.tab;
              const isAnswered = hasAnswer(state.answers, question);
              const mark = isActive ? "●" : isAnswered ? "✓" : "○";
              return (
                <text key={question.id}>
                  <span
                    style={{ fg: isActive ? t.planTitle : isAnswered ? t.planOptionCheck : t.textDim }}
                  >{`${mark} `}</span>
                  <span style={{ fg: isActive ? t.text : isAnswered ? t.textMuted : t.textDim }}>
                    {isActive ? <b>{tabLabel(question)}</b> : tabLabel(question)}
                  </span>
                </text>
              );
            })}
            <text>
              <span style={{ fg: isSendStep ? t.planTitle : t.textDim }}>{isSendStep ? "● " : "○ "}</span>
              <span style={{ fg: isSendStep ? t.text : t.textDim }}>{isSendStep ? <b>{"Send"}</b> : "Send"}</span>
            </text>
          </box>
        </box>
      )}

      {isSendStep ? (
        <SendView t={t} questions={questions} answers={state.answers} />
      ) : q ? (
        <QuestionBody t={t} question={q} state={state} />
      ) : null}

      <QuestionHints
        t={t}
        hints={hintsFor({ question: q, isSingle, isSendStep, isLastQuestion, editing: state.editing })}
      />
    </box>
  );
}

/** The keys that matter right now, in the order they are likely to be used. */
function hintsFor({
  question,
  isSingle,
  isSendStep,
  isLastQuestion,
  editing,
}: {
  question: PlanQuestion | undefined;
  isSingle: boolean;
  isSendStep: boolean;
  isLastQuestion: boolean;
  editing: boolean;
}): Array<[key: string, label: string]> {
  if (isSendStep)
    return [
      ["enter", "send"],
      ["←", "change an answer"],
      ["esc", "skip"],
    ];
  // Where enter leads from this question: straight to the model, or on to the next step.
  const onward = isSingle ? "send" : isLastQuestion ? "review & send" : "next";
  if (editing || question?.type === "text")
    return [
      ["enter", onward],
      ["esc", "skip"],
    ];
  if (question?.type === "multiselect")
    return [
      ["space", "tick"],
      ["enter", onward],
      ["↑↓", "move"],
      ...(isSingle ? [] : ([["←→", "questions"]] as Array<[string, string]>)),
      ["esc", "skip"],
    ];
  return [
    ["↑↓", "move"],
    ["enter", `pick${isSingle ? " & send" : ""}`],
    ...(isSingle ? [] : ([["←→", "questions"]] as Array<[string, string]>)),
    ["esc", "skip"],
  ];
}

function QuestionHints({ t, hints }: { t: Theme; hints: Array<[string, string]> }) {
  return (
    <box flexDirection="row" gap={3} marginTop={1} flexShrink={0}>
      {hints.map(([key, label]) => (
        <text key={`${key}-${label}`}>
          <span style={{ fg: t.text }}>{key}</span>
          <span style={{ fg: t.planHint }}>{` ${label}`}</span>
        </text>
      ))}
    </box>
  );
}

/* ── Question Body ────────────────────────────────────────── */

function QuestionBody({ t, question: q, state }: { t: Theme; question: PlanQuestion; state: PlanQuestionsState }) {
  const isMulti = q.type === "multiselect";
  const options = q.options ?? [];
  const showCustom = q.type !== "text";
  const totalItems = options.length + (showCustom ? 1 : 0);
  const isOnCustom = showCustom && state.selected === options.length;
  const customText = state.customInputs[q.id] ?? "";

  return (
    <box flexDirection="column">
      {/* Question text */}
      <box marginBottom={1}>
        <text fg={t.planQuestionText}>
          <b>{q.question}</b>
          {isMulti ? <span style={{ fg: t.textMuted }}>{" (select all that apply)"}</span> : null}
        </text>
      </box>

      {q.type === "text" ? (
        /* Free-form text input */
        <box backgroundColor={t.planInputBg} paddingLeft={1} paddingRight={1}>
          <text fg={t.planInputText}>
            {state.editing || customText ? (
              customText + (state.editing ? "▌" : "")
            ) : (
              <span style={{ fg: t.textMuted }}>{"Type your answer..."}</span>
            )}
          </text>
        </box>
      ) : (
        /* Options list */
        <box flexDirection="column">
          {options.map((opt, i) => {
            const isFocused = i === state.selected;
            const isPicked = isOptionPicked(state.answers, q, opt.id);
            return (
              <box
                key={opt.id}
                backgroundColor={isFocused ? t.selectedBg : undefined}
                paddingLeft={1}
                flexDirection="column"
              >
                <text>
                  <span style={{ fg: t.textMuted }}>{`${i + 1}. `}</span>
                  <span
                    style={{
                      fg: isFocused ? t.selected : isPicked ? t.planOptionCheck : t.text,
                    }}
                  >
                    {isMulti ? `[${isPicked ? "✓" : " "}] ${opt.label}` : opt.label}
                  </span>
                  {isPicked && !isMulti ? <span style={{ fg: t.planOptionCheck }}>{" ✓"}</span> : null}
                </text>
                {opt.description ? (
                  <box paddingLeft={isMulti ? 7 : 3}>
                    <text fg={t.textMuted}>{opt.description}</text>
                  </box>
                ) : null}
              </box>
            );
          })}

          {/* "Type your own answer" option */}
          {showCustom && (
            <box backgroundColor={isOnCustom ? t.selectedBg : undefined} paddingLeft={1}>
              {state.editing && isOnCustom ? (
                <box backgroundColor={t.planInputBg} paddingLeft={1} paddingRight={1} flexGrow={1}>
                  <text fg={t.planInputText}>{`${customText}▌`}</text>
                </box>
              ) : (
                <text>
                  <span style={{ fg: t.textMuted }}>{`${totalItems}. `}</span>
                  <span
                    style={{
                      fg: isOnCustom ? t.planOptionSelected : t.textMuted,
                    }}
                  >
                    {isMulti
                      ? `[${customText && isOptionPicked(state.answers, q, customText) ? "✓" : " "}] Type your own answer`
                      : "Type your own answer"}
                  </span>
                  {customText ? <span style={{ fg: t.textDim }}>{` (${customText})`}</span> : null}
                </text>
              )}
            </box>
          )}
        </box>
      )}
    </box>
  );
}

/* ── Send step ────────────────────────────────────────────── */

/** The answers as they will be sent, and the one action left: send them. */
function SendView({ t, questions, answers }: { t: Theme; questions: PlanQuestion[]; answers: PlanAnswers }) {
  const missing = questions.filter((q) => !hasAnswer(answers, q)).length;
  return (
    <box flexDirection="column">
      {questions.map((q) => {
        const val = formatAnswer(q, answers);
        const answered = val !== "(not answered)";
        return (
          <box key={q.id} paddingLeft={1}>
            <text>
              <span style={{ fg: t.textMuted }}>{`${tabLabel(q)}  `}</span>
              <span style={{ fg: answered ? t.text : t.warning }}>{answered ? val : "not answered"}</span>
            </text>
          </box>
        );
      })}
      {/* The send action itself, highlighted: Enter does exactly this. */}
      <box marginTop={1} backgroundColor={t.selectedBg} paddingLeft={1} paddingRight={1} flexShrink={0}>
        <text>
          <span style={{ fg: t.planTitle }}>
            <b>{"⏎ "}</b>
          </span>
          <span style={{ fg: t.selected }}>
            <b>{missing === 0 ? "Send answers to the model" : "Send answers to the model anyway"}</b>
          </span>
          {missing > 0 ? <span style={{ fg: t.textMuted }}>{`  (${missing} not answered; ← to answer)`}</span> : null}
        </text>
      </box>
    </box>
  );
}

/* ── Helpers ───────────────────────────────────────────────── */

function tabLabel(q: PlanQuestion): string {
  if (q.header) return q.header;
  const words = q.question.replace(/[?.,!:]+$/, "").split(/\s+/);
  const key = words.find(
    (w) => w.length > 2 && !/^(what|how|should|which|does|the|and|for|are|can|will|you|this|that|with|from)$/i.test(w),
  );
  return key ?? words[0] ?? "Question";
}

function hasAnswer(answers: PlanAnswers, q: PlanQuestion): boolean {
  const a = answers[q.id];
  if (!a) return false;
  if (Array.isArray(a)) return a.length > 0;
  return a.trim().length > 0;
}

function isOptionPicked(answers: PlanAnswers, q: PlanQuestion, optionId: string): boolean {
  const a = answers[q.id];
  if (!a) return false;
  if (Array.isArray(a)) return a.includes(optionId);
  return a === optionId;
}

function formatAnswer(q: PlanQuestion, answers: PlanAnswers): string {
  const a = answers[q.id];
  if (!a) return "(not answered)";
  if (q.type === "text") return (a as string) || "(not answered)";
  if (q.type === "select") {
    const opt = q.options?.find((o) => o.id === a);
    return (opt?.label ?? (a as string)) || "(not answered)";
  }
  const arr = a as string[];
  if (arr.length === 0) return "(not answered)";
  return arr.map((id) => q.options?.find((o) => o.id === id)?.label ?? id).join(", ");
}

/** Desktop-style ask_user questions as panel questions (ids q1.., options o1..). */
export function askToPlanQuestions(questions: AskQuestion[]): PlanQuestion[] {
  return questions.map((q, qi) => ({
    id: `q${qi + 1}`,
    question: q.question,
    header: q.header,
    type: !q.options?.length ? "text" : q.multiSelect ? "multiselect" : "select",
    options: q.options?.map((o, oi) => ({ id: `o${oi + 1}`, label: o.label, description: o.description })),
  }));
}

export function formatPlanAnswers(questions: PlanQuestion[], answers: PlanAnswers): string {
  return formatQuestionAnswers(questions, answers, "Here are my answers to the plan questions:\n");
}

/** One "- question: answer" line per question under a heading. */
export function formatQuestionAnswers(questions: PlanQuestion[], answers: PlanAnswers, heading: string): string {
  return [heading, ...questions.map((q) => `- ${q.question}: ${formatAnswer(q, answers)}`)].join("\n");
}
