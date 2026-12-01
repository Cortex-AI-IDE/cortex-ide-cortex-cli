import { describe, expect, it } from "vitest";
import { todoProgress, todosFromToolArgs } from "./todos";

describe("todo panel data", () => {
  it("reads the list from todo_write arguments and counts progress", () => {
    const todos = todosFromToolArgs(
      JSON.stringify({
        todos: [
          { id: "1", content: "Read config", status: "completed" },
          { id: "2", content: "Run tests", activeForm: "Running tests", status: "in_progress" },
          { id: "3", content: "Update docs", status: "pending" },
          { id: "4", status: "pending" },
        ],
      }),
    );
    expect(todos).toHaveLength(3);
    const progress = todoProgress(todos ?? []);
    expect(progress).toMatchObject({ done: 1, total: 3 });
    expect(progress.active?.activeForm).toBe("Running tests");
  });

  it("ignores arguments that are not a todo list", () => {
    expect(todosFromToolArgs("not json")).toBeNull();
    expect(todosFromToolArgs(JSON.stringify({ question: "x" }))).toBeNull();
  });
});
