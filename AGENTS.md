# AGENTS.md

Guidance for AI agents and humans working **on OpenTask itself**. (How agents *use* OpenTask in other projects is in `skills/` and `templates/agents-block.md`.)

## Working in parallel with other agents

If you were started with `OPENTASK_AGENT` set, **other agents are editing this repository at the same time.** Before anything else, run `opentask agent mine` and `opentask agents`. Hold a task before you edit, work only in your own worktree, and never merge or push.

## What this is

OpenTask is a local-first coordination and verification layer for humans and AI coding agents. One SQLite database per repository holds tasks, dependencies, claims (with leases and file scopes) and an event log. Humans and agents reach it through the same engine, over a CLI now and MCP and a TUI later.

It is **not** an agent, not a Jira clone, and it does not launch or control agents. Read `docs/PRD.md` before making product decisions.

## Commands

```bash
pnpm install
pnpm dev -- list             # run the CLI from source
pnpm check                   # typecheck + all tests. Run before every handoff
pnpm test                    # tests only (they do not typecheck)
pnpm build                   # compile to dist/
pnpm sync-skills             # after editing a dev-* skill: mirror .claude/skills to .agents/skills
```

Node 22.13 or newer. SQLite is Node's built-in `node:sqlite`: no native build step.

## Layout

```
src/core/    engine, state machine, permissions, contract. Knows no interface.
src/db/      sqlite driver wrapper, transactions, migrations
src/shared/  errors, clock, glob overlap, repo/db location
src/cli/     commander commands, output formatting, AGENTS.md block, init
src/theme/   Catppuccin Mocha colors, status symbols
src/mcp/     MCP server (stdio)      src/tui/   interactive board (Ink + React); model/views/forms are pure, App.tsx is the only stateful part
skills/      skills shipped to users' agents (`opentask init` installs them into .claude/skills and .agents/skills)
.claude/skills/   skills for developing this repo (dev-*); mirrored to .agents/skills/ by `pnpm sync-skills`
docs/        PRD, architecture, domain model, coordination, permissions, ADRs
tests/       vitest; tests/helpers has FakeClock and the tsx loader
```

## Rules

- **Read `.claude/skills/dev-engine-invariants/SKILL.md` before touching `src/core` or `src/db`.** The invariants there are what keeps two agents from taking the same task.
- Adding a capability: follow `dev-add-command`. Changing the schema: follow `dev-add-migration`.
- TypeScript strict, ESM. Relative imports end in `.js`.
- No new runtime dependency without an ADR in `docs/adr/`. The dependency list is short on purpose (`commander`, `zod`, `chalk`, the MCP SDK, and `ink` + `react` for the board, which load only inside `opentask board`).
- The engine has no background process, timer or heartbeat. Do not add one.
- Code, comments, skills, README: English. Design documents under `docs/`: Indonesian with English technical terms.
- Keep the agent surface small. Every `opentask agent` command costs tokens in every agent's context.

## Definition of done

`pnpm check` passes. New behavior has a test and the nearest abuse case has a test. If claiming, transactions or migrations changed, `tests/race.test.ts` passes. Docs and `CHANGELOG.md` updated.

## Out of scope for the MVP

Web dashboard, cloud sync, launching or controlling agent processes, auto-dispatch, cross-machine coordination, authentication. Do not start these.

<!-- opentask:begin -->
## OpenTask coordination

This repository coordinates work between several coding agents with OpenTask. Task state lives outside git. Use the CLI and never edit the database.

Identity: the human starts you with `OPENTASK_AGENT` set (for example `OPENTASK_AGENT=opencode#1`). Check with `opentask agent whoami`. If you were given a name but `whoami` shows another, put `--as <name>` right after `agent` in every command. Do not rely on `export` inside your session.

Workflow:
1. `opentask agent ready` lists the tasks you may take, highest priority first.
2. `opentask agent claim <id> --files "<glob>" ...` takes a task and declares the files you will edit. On `E_CLAIMED`, `E_NOT_READY` or `E_SCOPE_CONFLICT`, pick another task. Never edit files claimed by another task.
3. `opentask agent show <id>` prints the contract. Stay inside its scope.
4. `opentask agent note <id> "<progress>"` after each meaningful step. It renews your lease. If the reply says `contractChanged: true`, read the contract again.
5. Blocked: `opentask agent block <id> -m "<reason>"`. Stopping early: write the structured handoff with `opentask agent handoff <id> --done "<what works>" --remaining "<what is left>" --watch-out "<trap>"`, then `opentask agent release <id> -m "<state of the work>"`.
6. Finished: `opentask agent submit <id> -m "<summary and evidence>"`. OpenTask runs the task's verify command itself in your worktree and **blocks submit with `E_VERIFY_FAILED` if it fails**; run it yourself first, fix before submitting. `--no-verify` skips it. If the task asks for a self-review, add `--self-review "<what you checked against each acceptance criterion>"`; submit refuses without it.
7. Reviewing: `opentask agent reviews` lists work by other agents that the human opened to peer review (never your own, never a task you worked on). Read its contract, run its verify command, then `opentask agent review <id> approve|reject -m "<what you checked and found>"`. A comment is required.
8. Git: commit with the git identity as it is configured; never run `git config user.*` or pass `--author`. Keep subjects short, imperative and plain. Do not put a task id or your agent name in a commit subject or a branch name. If you want the link, add `Task: OT-<id>` and `Agent: <name>` lines to the commit body. Never push or merge.

Rules: a human marks work done, or another agent only when the human chose peer review for that task. Do not change the scope, contract or dependencies of tasks you did not create. Tasks you add with `opentask agent add` start as drafts until a human approves them.
<!-- opentask:end -->
