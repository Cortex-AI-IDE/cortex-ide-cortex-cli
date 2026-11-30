---
name: planning-and-task-breakdown
description: Turn a goal into an ordered, verifiable task list before coding. Use when a request spans multiple files or steps, when scope is fuzzy, or when the user asks for a plan. Prevents wandering implementations and half-finished work.
---

# Planning and Task Breakdown

Code written without a plan optimizes for the first file you happened to
open. Plan first; the plan is cheap and the rewrite is not.

## Producing the plan

1. **Restate the goal** in one sentence, including the DONE condition
   ("done = the dialog never appears when the buffer is unedited").
2. **Explore before promising.** Grep/Read the code paths involved.
   A plan referencing functions you have not seen is fiction.
3. **Break into tasks** that are each: independently verifiable, one
   concern, ordered so the system works after every task. Prefer 3-7 tasks;
   more means the goal needs splitting.
4. **Mark risks**, not vibes: name the specific file/function where the
   uncertainty lives and what evidence would resolve it.
5. **Record it with the todo_write tool** so progress is visible.

## Task quality bar

Each task states WHAT changes, WHERE (file/function), and HOW IT IS
VERIFIED (test name, command, or observable behavior). "Improve X" is not
a task; "cap the retry queue in `_call_js` (memory_manager.py) and assert
the cap in test_memory_manager_call_js" is.

## Working the plan

- Work the todo list in order. Never silently reorder or drop a task —
  say so if one becomes unnecessary.
- A task is complete only when its verification ran and passed.
- If exploration invalidates the plan, stop and revise the plan out loud
  instead of improvising.

## Anti-patterns

- Planning by enumerating every possibility instead of recommending one.
- Tasks that cannot fail ("review the code", "make sure it works").
- Starting to code while the "plan" exists only in your head.
