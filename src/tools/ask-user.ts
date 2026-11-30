import readline from "readline";
import type { ToolResult } from "../types/index";

export interface AskUserParams {
  question: string;
  options?: string[];
}

export type AskUserHandler = (question: string, options?: string[]) => Promise<string>;

/**
 * Ask the user a question and wait for their answer.
 *
 * Resolution order:
 * 1. An injected handler (the interactive TUI registers one that routes the
 *    question into the chat and resolves when the user replies).
 * 2. Direct stdin prompt when running headless in a real terminal.
 * 3. A non-interactive run has no user, so the model is told to make a
 *    stated assumption and continue.
 */
export async function executeAskUser(params: AskUserParams, handler?: AskUserHandler): Promise<ToolResult> {
  const question = params.question?.trim();
  if (!question) {
    return { success: false, error: "question is required" };
  }

  const options = params.options?.map((option) => option.trim()).filter(Boolean) ?? [];
  const formatted =
    options.length > 0
      ? `${question}\n\nOptions:\n${options.map((option, i) => `  ${i + 1}. ${option}`).join("\n")}`
      : question;

  if (handler) {
    try {
      const answer = (await handler(question, options.length > 0 ? options : undefined)).trim();
      if (!answer) {
        return {
          success: false,
          error: "The user submitted an empty answer. Ask again or proceed with a stated assumption.",
        };
      }
      return { success: true, output: `User answer: ${answer}` };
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
      const answer = await new Promise<string>((resolve) => {
        rl.question(`\n${formatted}\n> `, resolve);
      });
      const trimmed = answer.trim();
      return { success: true, output: trimmed ? `User answer: ${trimmed}` : "User submitted an empty answer." };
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
