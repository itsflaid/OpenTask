---
name: dev-add-command
description: Add a capability to OpenTask end to end (engine method, permission, CLI command, agent instructions, docs, tests). Use when adding any new action a human or an agent can perform.
---

# Adding a command

A new capability touches several places. Do them in this order so nothing is left half wired.

## 1. Decide who may do it

Open `docs/PERMISSIONS.md`. Add a row for the new action and decide human, agent (owner only, or any), system. When in doubt the answer is human only. The agent surface is deliberately small: every agent command costs tokens in every agent's context and widens what a misbehaving agent can do.

## 2. Engine

- Add the action name to `Action` and the rule to `can()` in `src/core/permissions.ts`.
- Add the method to `Engine` following `dev-engine-invariants`: transaction, `assertCan`, `setStatus` if the status changes, an event.
- Export new types from `src/core/index.ts`.

## 3. CLI

- Human action: top-level command in `src/cli/index.ts`, wrapped with `act('human', fn, true)`. The final `true` turns on `gateHuman`, which refuses an agent session and a non-interactive shell. Use `false` only for read-only commands.
- Agent action: subcommand of `agent`, wrapped with `act('agent', fn)`. Print one short line on success. Every command supports `--json` through `emit`, so the JSON shape is part of the contract: do not rename fields casually.
- Errors need no handling in the command. `act` turns `OpenTaskError` into a message and exit code 1.

## 4. Tell the agents

- If an agent command changed, update `AGENTS_BLOCK` in `src/cli/agents-block.ts` **and** `templates/agents-block.md`. They must be byte-identical. A test fails if they drift.
- Update the matching skill under `skills/` (usually `opentask-worker`) and the error table if you added an error code.

## 5. Tests

- Engine behavior: `tests/lifecycle.test.ts`, with `makeEngine()` and `FakeClock`.
- The command itself: `tests/cli.test.ts`, which runs the real CLI in a temporary git repository.
- Add one test for the refusal case (wrong actor, wrong state).

## 6. Docs

Update `docs/PERMISSIONS.md`, and `docs/COORDINATION.md` or `docs/DOMAIN-MODEL.md` where the behavior changes. Add a line to `CHANGELOG.md`.

## Later: MCP

When the MCP server exists, its tools mirror the `agent` subcommands one to one. A command added only to the human surface never appears in MCP. Do not add an MCP tool that has no `agent` command behind it.
