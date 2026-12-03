---
name: dev-engine-invariants
description: Rules and checklist for changing OpenTask's core engine (src/core, src/db). Use before editing engine.ts, permissions.ts, transitions.ts, tx.ts or migrations, and again before calling the change done.
---

# Changing the core engine safely

The engine is the one place where coordination rules live. The CLI, the MCP server and the TUI are thin. A bug here is a double-booked task or a lost write, so these rules are not style preferences.

## Invariants

1. **`src/core` and `src/db` import nothing from `src/cli`, `src/mcp`, `src/tui` or `src/theme`.** The engine must run with no interface at all.
2. **Every state-changing method runs inside `this.tx(...)`.** The outer transaction is `BEGIN IMMEDIATE`, which takes the write lock before any read. Reading, deciding and then writing outside one transaction creates a race between processes.
3. **Check permission first.** Call `assertCan(actor, '<action>', ctx)` before touching data. Where the answer depends on the task (an agent editing its own draft), do it after reading the row, still inside the transaction.
4. **Change status only through `setStatus`.** It calls `assertTransition`. A new status or edge goes into `TRANSITIONS` in `transitions.ts`, the `CHECK` constraint in a new migration, and `docs/DOMAIN-MODEL.md`.
5. **Every state change writes an event** with `this.event(actor, type, taskId, payload)`. The activity log is the audit trail and the handoff history.
6. **Time comes from `this.clock.now()`.** Never `Date.now()` or `new Date()` in the engine. Tests drive time with `FakeClock`.
7. **Failures are `OpenTaskError` with a code from `ErrorCode`** (`src/shared/errors.ts`). A new code is documented in `docs/COORDINATION.md` and in the error table of `skills/opentask-worker/SKILL.md`.
8. **Reads that must be current call `reapExpired()` first** (`readyTasks` does). There is no background process, and none may be added: recovery runs lazily, at claim time and queue-read time.
9. **The database guarantees what code cannot.** One active claim per task is enforced by the partial unique index `one_active_claim_per_task`, in addition to the checks in code. Keep that belt and braces.
10. **A human's tasks are theirs.** An agent can create drafts, claim, note, block, release and submit what it holds, and edit only the drafts it created. Anything that lets an agent change the readiness or structure of a human task is a permission bug. (Draft children do not count towards a human parent for this reason.)
11. **`node:sqlite` is imported only in `src/db/sqlite.ts`.**

## Checklist before you say it is done

- [ ] `pnpm check` passes (typecheck and all tests). Vitest does not typecheck, so run both.
- [ ] A test covers the new behavior and one test covers the nearest way it could be abused.
- [ ] If you touched claiming, transactions or migrations: `pnpm test tests/race.test.ts` passes. To be sure the race test still bites, temporarily change `BEGIN IMMEDIATE` to `BEGIN` in `src/db/tx.ts`, confirm it fails, and put it back.
- [ ] `docs/` describes the new behavior (PERMISSIONS, DOMAIN-MODEL or COORDINATION, whichever it touches).
- [ ] `CHANGELOG.md` has a line under Unreleased.

## Do not

- Do not add a daemon, timer, heartbeat loop or file watcher to the engine.
- Do not read `actor.kind` from user input inside the engine. The interface decides who the actor is.
- Do not edit a migration that has been released. Add a new one (`dev-add-migration`).
- Do not catch an `OpenTaskError` inside the engine to hide it.
