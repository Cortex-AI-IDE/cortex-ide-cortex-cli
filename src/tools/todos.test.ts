import fs from "fs";
import os from "os";
import path from "path";
import { afterEach, describe, expect, it } from "vitest";
import { executeTodoWrite, hasUnfinishedTodos, loadTodos, remainingTodos, type TodoItem, todosPath } from "./todos";

let tmp: string | null = null;

afterEach(() => {
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
  tmp = null;
});

function makeCwd(): string {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "cortex-todos-"));
  return tmp;
}

const sample: TodoItem[] = [
  { id: "1", content: "Plan the work", status: "completed" },
  { id: "2", content: "Implement the feature", status: "in_progress", activeForm: "Implementing the feature" },
  { id: "3", content: "Verify everything", status: "pending" },
];

describe("executeTodoWrite", () => {
  it("persists todos and loads them back", () => {
    const cwd = makeCwd();
    const result = executeTodoWrite(sample, cwd);
    expect(result.success).toBe(true);
    expect(fs.existsSync(todosPath(cwd))).toBe(true);
    expect(loadTodos(cwd)).toEqual(sample);
  });

  it("summarizes counts in the output", () => {
    const cwd = makeCwd();
    const result = executeTodoWrite(sample, cwd);
    expect(result.output).toContain("1 pending, 1 in progress, 1 completed");
    expect(result.output).toContain("[~] 2: Implement the feature");
    expect(result.output).toContain("[x] 1: Plan the work");
    expect(result.output).toContain("[ ] 3: Verify everything");
  });

  it("rejects an invalid status", () => {
    const cwd = makeCwd();
    const result = executeTodoWrite([{ id: "1", content: "x", status: "done" }], cwd);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/status must be one of/);
  });

  it("rejects duplicate ids", () => {
    const cwd = makeCwd();
    const result = executeTodoWrite(
      [
        { id: "1", content: "a", status: "pending" },
        { id: "1", content: "b", status: "pending" },
      ],
      cwd,
    );
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/duplicate todo id/);
  });

  it("rejects more than the maximum number of todos", () => {
    const cwd = makeCwd();
    const many = Array.from({ length: 51 }, (_, i) => ({
      id: String(i),
      content: `t${i}`,
      status: "pending" as const,
    }));
    const result = executeTodoWrite(many, cwd);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/maximum is 50/);
  });

  it("rejects non-array input", () => {
    const cwd = makeCwd();
    const result = executeTodoWrite({ nope: true }, cwd);
    expect(result.success).toBe(false);
    expect(result.error).toMatch(/must be an array/);
  });

  it("returns an empty list when nothing was saved", () => {
    const cwd = makeCwd();
    expect(loadTodos(cwd)).toEqual([]);
  });
});

describe("todo lifecycle", () => {
  const list: TodoItem[] = [
    { id: "1", content: "done", status: "completed" },
    { id: "2", content: "doing", status: "in_progress" },
    { id: "3", content: "later", status: "pending" },
  ];

  it("keeps only unfinished work for the next prompt", () => {
    expect(remainingTodos(list).map((todo) => todo.id)).toEqual(["2", "3"]);
    expect(remainingTodos([{ id: "1", content: "done", status: "completed" }])).toEqual([]);
  });

  it("reports whether a panel has anything to show", () => {
    expect(hasUnfinishedTodos(list)).toBe(true);
    expect(hasUnfinishedTodos([{ id: "1", content: "done", status: "completed" }])).toBe(false);
    expect(hasUnfinishedTodos([])).toBe(false);
  });
});
