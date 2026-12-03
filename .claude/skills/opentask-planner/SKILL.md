---
name: opentask-planner
description: Break a goal into OpenTask draft tasks with dependencies, file scopes and acceptance criteria for a human to approve. Use when asked to plan, decompose or split a feature across several agents.
---

# Planning work for OpenTask

Your job is to turn a goal into a set of tasks that several agents can work on at the same time without colliding. You propose; a human approves. Everything you add starts as a draft, and nobody can claim a draft.

## What makes a good task

- **One agent, one sitting.** About an hour of focused work, touching one area. If you cannot say it in one sentence, split it.
- **A disjoint file scope.** Each task lists the files it will edit (`--files`). Two tasks that can run in parallel must not overlap. If two tasks need the same file, they are not parallel: add a dependency.
- **Acceptance criteria you can check.** "Login returns a token for valid credentials" is checkable. "Auth works well" is not. Add each with `--accept`.
- **A verify command** when one exists (`pnpm test auth`). The human edits it in later if you do not know it.
- **Real dependencies only.** Add `--after <id>` only when the task truly cannot start before the other is done: it needs the schema, the API shape, the types. Do not chain tasks "to be safe". Every unnecessary dependency removes parallelism.

## Procedure

1. Read the goal. Look at the repository enough to know where things live. Do not plan from the task title alone.
2. Run `opentask list` so you do not duplicate existing tasks.
3. Create the parent: `opentask agent add "<goal>" -d "<one paragraph>"`.
4. Create the children in dependency order so you have their ids:
   `opentask agent add "<title>" --parent <parent-id> --files "<glob>" --accept "<criterion>" --after <id>`
5. Run `opentask list` and read the tree. Check three things:
   - Can at least two tasks start immediately? If everything is a single chain, look again for what can be parallel.
   - Does any pair of parallel tasks share files?
   - Does every leaf have at least one acceptance criterion?
6. Tell the user the plan in a few lines and ask them to approve it with `opentask approve <parent-id> --recursive`. You cannot approve it yourself.

## Shape of a typical feature

A common order: contract first (types, schema, API shape), then the pieces that depend on it in parallel, then integration.

- *Schema or types* has no dependencies.
- *Backend* and *frontend* both depend on the contract, not on each other. The frontend works against the agreed API shape written in the task's constraints.
- *Integration tests* depend on everything.

Put the interface in the contract text of the first task (`-d`) so later agents read the same shape instead of inventing their own.

## Do not

- Do not create tasks for work nobody asked for.
- Do not assign tasks to specific agents unless the user said so.
- Do not edit tasks a human created. Propose changes in your message instead.
- Do not start working on a task you just planned. Planning and doing are separate sessions.
