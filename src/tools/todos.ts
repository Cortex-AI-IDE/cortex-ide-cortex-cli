import fs from "fs";
import path from "path";
import type { ToolResult } from "../types/index";

export type TodoStatus = "pending" | "in_progress" | "completed";

export interface TodoItem {
  id: string;
  content: string;
  status: TodoStatus;
  activeForm?: string;
}

const MAX_TODOS = 50;
const VALID_STATUSES: TodoStatus[] = ["pending", "in_progress", "completed"];

export function todosPath(cwd: string): string {
  return path.join(cwd, ".cortex", "cli", "todos.json");
}

export function loadTodos(cwd: string): TodoItem[] {
  try {
    const raw = fs.readFileSync(todosPath(cwd), "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TodoItem[]) : [];
  } catch {
    return [];
  }
}

function validateTodos(todos: unknown): { todos?: TodoItem[]; error?: string } {
  if (!Array.isArray(todos)) {
    return { error: "todos must be an array" };
  }
  if (todos.length > MAX_TODOS) {
    return { error: `Too many todos (${todos.length}); the maximum is ${MAX_TODOS}` };
  }

  const seen = new Set<string>();
  const valid: TodoItem[] = [];
  for (const [index, entry] of todos.entries()) {
    if (!entry || typeof entry !== "object") {
      return { error: `todos[${index}] must be an object` };
    }
    const item = entry as Record<string, unknown>;
    const id = typeof item.id === "string" ? item.id.trim() : "";
    const content = typeof item.content === "string" ? item.content.trim() : "";
    const status = item.status;
    if (!id) return { error: `todos[${index}].id must be a non-empty string` };
    if (!content) return { error: `todos[${index}].content must be a non-empty string` };
    if (status !== "pending" && status !== "in_progress" && status !== "completed") {
      return { error: `todos[${index}].status must be one of: ${VALID_STATUSES.join(", ")}` };
    }
    if (seen.has(id)) return { error: `duplicate todo id "${id}"` };
    seen.add(id);
    valid.push({
      id,
      content,
      status,
      ...(typeof item.activeForm === "string" && item.activeForm.trim() ? { activeForm: item.activeForm.trim() } : {}),
    });
  }
  return { todos: valid };
}

/** Replace the workspace todo list with the given items and summarize it. */
export function executeTodoWrite(rawTodos: unknown, cwd: string): ToolResult {
  const { todos, error } = validateTodos(rawTodos);
  if (error || !todos) {
    return { success: false, error: error ?? "invalid todos" };
  }

  try {
    const target = todosPath(cwd);
    fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
    fs.writeFileSync(target, JSON.stringify(todos, null, 2), { mode: 0o600 });
  } catch (err: unknown) {
    return { success: false, error: err instanceof Error ? err.message : String(err) };
  }

  const counts = { pending: 0, in_progress: 0, completed: 0 };
  for (const todo of todos) counts[todo.status] += 1;
  const lines = todos.map((todo) => {
    const box = todo.status === "completed" ? "[x]" : todo.status === "in_progress" ? "[~]" : "[ ]";
    return `${box} ${todo.id}: ${todo.content}`;
  });

  return {
    success: true,
    output:
      `Saved ${todos.length} todo(s): ${counts.pending} pending, ${counts.in_progress} in progress, ${counts.completed} completed.\n` +
      lines.join("\n"),
  };
}

/** The todo list a todo_write call carried, or null if the call was not one. */
export function todosFromToolArgs(rawArgs: string): TodoItem[] | null {
  try {
    const parsed = JSON.parse(rawArgs) as { todos?: unknown };
    if (!Array.isArray(parsed.todos)) return null;
    return parsed.todos.filter(
      (t): t is TodoItem => !!t && typeof t === "object" && typeof (t as TodoItem).content === "string",
    );
  } catch {
    return null;
  }
}

/** The items that still need work; completed ones are history, not tasks. */
export function remainingTodos(todos: TodoItem[]): TodoItem[] {
  return todos.filter((todo) => todo.status !== "completed");
}

/** True while at least one item is pending or in progress. */
export function hasUnfinishedTodos(todos: TodoItem[]): boolean {
  return todos.some((todo) => todo.status !== "completed");
}

export function todoProgress(todos: TodoItem[]): { done: number; total: number; active?: TodoItem } {
  return {
    done: todos.filter((t) => t.status === "completed").length,
    total: todos.length,
    active: todos.find((t) => t.status === "in_progress"),
  };
}
