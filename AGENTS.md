# AGENTS.md

Guidance for AI agents and humans working **on OpenTask itself**. (How agents *use* OpenTask in other projects is in `skills/` and `templates/agents-block.md`.)

## Working in parallel with other agents

If you were started with `OPENTASK_AGENT` set, **other agents are editing this repository at the same time.** Before anything else, read `docs/DEV-WORKFLOW.md` and run `opentask agent mine` and `opentask agents`. Hold a task before you edit, work only in your own worktree, and never merge or push.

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
src/mcp/     placeholder (V0.2)      src/tui/   placeholder (V0.5)
skills/      skills shipped to users' agents (`opentask init` installs them into .claude/skills and .agents/skills)
.claude/skills/   skills for developing this repo (dev-*); mirrored to .agents/skills/ by `pnpm sync-skills`
docs/        PRD, architecture, domain model, coordination, permissions, ADRs
tests/       vitest; tests/helpers has FakeClock and the tsx loader
```

## Rules

- **Read `.claude/skills/dev-engine-invariants/SKILL.md` before touching `src/core` or `src/db`.** The invariants there are what keeps two agents from taking the same task.
- Adding a capability: follow `dev-add-command`. Changing the schema: follow `dev-add-migration`.
- TypeScript strict, ESM. Relative imports end in `.js`.
- No new runtime dependency without an ADR in `docs/adr/`. The dependency list is short on purpose (`commander`, `zod`, `chalk`).
- The engine has no background process, timer or heartbeat. Do not add one.
- Code, comments, skills, README: English. Design documents under `docs/`: Indonesian with English technical terms.
- Keep the agent surface small. Every `opentask agent` command costs tokens in every agent's context.

## Definition of done

`pnpm check` passes. New behavior has a test and the nearest abuse case has a test. If claiming, transactions or migrations changed, `tests/race.test.ts` passes. Docs and `CHANGELOG.md` updated.

## Out of scope for the MVP

Web dashboard, cloud sync, launching or controlling agent processes, auto-dispatch, cross-machine coordination, authentication. Do not start these.
