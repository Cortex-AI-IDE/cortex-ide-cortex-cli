import readline from "readline";
import type { ToolResult } from "../types/index";

/** One question, in Cortex Desktop's AskUserQuestion shape. */
export interface AskQuestion {
  question: string;
  /** Short label shown as the question's tab (max ~12 chars). */
  header?: string;
  /** 2-4 choices; none makes it a free-text question. */
  options?: { label: string; description?: string }[];
  multiSelect?: boolean;
}

export interface AskUserParams {
  questions: AskQuestion[];
}

/** Shows the questions and resolves with the user's answers as text. */
export type AskUserHandler = (questions: AskQuestion[]) => Promise<string>;

export const MAX_QUESTIONS = 4;
export const MAX_OPTIONS = 4;

function cleanQuestions(raw: AskQuestion[] | undefined): { questions?: AskQuestion[]; error?: string } {
  const list = Array.isArray(raw) ? raw : [];
  if (list.length === 0) return { error: "questions is required (1-4 questions)" };
  if (list.length > MAX_QUESTIONS)
    return { error: `Too many questions (${list.length}); ask at most ${MAX_QUESTIONS}` };
  const questions: AskQuestion[] = [];
  for (const [i, q] of list.entries()) {
    const question = q?.question?.trim();
    if (!question) return { error: `questions[${i}].question is required` };
    const options = (q.options ?? [])
      .map((o) => ({ label: o?.label?.trim() ?? "", description: o?.description?.trim() || undefined }))
      .filter((o) => o.label);
    if (options.length > MAX_OPTIONS) {
      return { error: `questions[${i}] has ${options.length} options; offer at most ${MAX_OPTIONS}` };
    }
    questions.push({
      question,
      header: q.header?.trim() || undefined,
      options: options.length > 0 ? options : undefined,
      multiSelect: options.length > 0 && q.multiSelect === true,
    });
  }
  return { questions };
}

/** Plain-text version of the questions, for terminals without the TUI. */
export function formatQuestionsText(questions: AskQuestion[]): string {
  return questions
    .map((q, qi) => {
      const head = `${questions.length > 1 ? `${qi + 1}. ` : ""}${q.header ? `[${q.header}] ` : ""}${q.question}`;
      const opts = (q.options ?? []).map(
        (o, i) => `   ${i + 1}) ${o.label}${o.description ? ` - ${o.description}` : ""}`,
      );
      const hint = q.options ? (q.multiSelect ? "   (pick one or more, e.g. 1,3, or type your own)" : "") : "";
      return [head, ...opts, hint].filter(Boolean).join("\n");
    })
    .join("\n\n");
}

/** Turn a typed reply ("2", "1,3" or free text) into the chosen labels. */
export function resolveTypedAnswer(q: AskQuestion, typed: string): string {
  const text = typed.trim();
  const options = q.options ?? [];
  if (!text || options.length === 0) return text;
  const parts = text.split(/[\s,]+/).filter(Boolean);
  const picks = parts.map((p) => Number(p));
  const allNumbers = picks.every((n) => Number.isInteger(n) && n >= 1 && n <= options.length);
  if (!allNumbers || (!q.multiSelect && picks.length !== 1)) return text;
  return picks.map((n) => options[n - 1].label).join(", ");
}

/**
 * Ask the user up to four questions and wait for their answers.
 *
 * Resolution order:
 * 1. An injected handler (the interactive TUI shows a question panel with
 *    selectable options and resolves when the user submits).
 * 2. Direct stdin prompt when running headless in a real terminal.
 * 3. A non-interactive run has no user, so the model is told to make a
 *    stated assumption and continue.
 */
export async function executeAskUser(params: AskUserParams, handler?: AskUserHandler): Promise<ToolResult> {
  const { questions, error } = cleanQuestions(params.questions);
  if (error || !questions) return { success: false, error: error ?? "invalid questions" };

  if (handler) {
    try {
      const answer = (await handler(questions)).trim();
      if (!answer) {
        return {
          success: false,
          error: "The user submitted an empty answer. Ask again or proceed with a stated assumption.",
        };
      }
      return { success: true, output: answer };
    } catch (err: unknown) {
      return { success: false, error: err instanceof Error ? err.message : String(err) };
    }
  }

  if (process.env.CORTEX_TUI === "1") {
    return {
      success: true,
      output:
        "The interactive UI could not deliver this question. Make a reasonable assumption, state it briefly, and continue.",
    };
  }

  if (process.stdin.isTTY) {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
    try {
      const lines: string[] = ["User answers:"];
      for (const q of questions) {
        const typed = await new Promise<string>((resolve) => {
          rl.question(`\n${formatQuestionsText([q])}\n> `, resolve);
        });
        lines.push(`- ${q.question}: ${resolveTypedAnswer(q, typed) || "(no answer)"}`);
      }
      return { success: true, output: lines.join("\n") };
    } finally {
      rl.close();
    }
  }

  return {
    success: true,
    output:
      "No user is available to answer right now (non-interactive run). " +
      "Make a reasonable assumption, state it briefly, and continue.",
  };
}

/**
 * Pair each question with the answer in an ask_user result ("User answers:"
 * then one "- question: answer" line each). A result without those lines
 * (dismissed, no user) gives every question that text as its answer.
 */
export function pairAskAnswers(questions: AskQuestion[], output: string): { label: string; answer: string }[] {
  const lines = output.split("\n");
  const label = (q: AskQuestion) => q.header || q.question;
  if (lines[0]?.trim() !== "User answers:") return questions.map((q) => ({ label: label(q), answer: output.trim() }));
  return questions.map((q, i) => {
    const line = lines[i + 1] ?? "";
    const prefix = `- ${q.question}: `;
    return { label: label(q), answer: line.startsWith(prefix) ? line.slice(prefix.length) : line.replace(/^- /, "") };
  });
}
