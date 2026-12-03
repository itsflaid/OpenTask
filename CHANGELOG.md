# Changelog

All notable changes to OpenTask. Format follows [Keep a Changelog](https://keepachangelog.com/), versions follow [SemVer](https://semver.org/).

## [Unreleased]

### Added

- Core engine: tasks with parent/child hierarchy, dependencies with cycle detection, computed readiness, `draft`/`todo`/`in_progress`/`blocked`/`review`/`done`/`cancelled` lifecycle with an explicit transition table.
- Atomic claiming (`BEGIN IMMEDIATE` plus a partial unique index), leases renewed by notes, lazy recovery of expired leases, claim epochs, advisory file-scope conflict detection.
- Permission model for human, agent and system actors. Agents propose drafts; only humans approve, review, cancel or reopen.
- Task contracts (objective, scope, constraints, acceptance) with a version counter, so a holder learns when the contract changed under it.
- Event log for every state change.
- SQLite storage in the git common directory, shared by all worktrees of a repository. Built on Node's `node:sqlite`.
- CLI with a human surface and an `opentask agent` surface, `--json` everywhere, Catppuccin Mocha output with `NO_COLOR` and ASCII fallbacks.
- `opentask init`: database, an idempotent block in `AGENTS.md`, and the agent skills.
- Agent skills: worker, planner, handoff, review, recovery. `init` installs them into `.claude/skills` and `.agents/skills` (`--skills-target` to choose), so Claude Code, OpenCode, Codex, Gemini CLI and Antigravity all see them.
- `opentask agent mine` to find the tasks you hold after a restart or context reset, and `opentask agent --as <name>` to set identity when the environment does not carry it.
- `opentask list` counts work items only; containers are not counted in progress.
- Tests, including a multi-process claim race.
- Windows support for the test suite: `node:fs` temp directories, closed SQLite handles, and LF enforced with `.gitattributes`.
- `opentask mcp`: a stdio MCP server exposing the agent tools over the same engine, with Zod-validated inputs, `E_*` errors and identity only from `OPENTASK_AGENT`. Backed by `@modelcontextprotocol/sdk` (ADR 0011).
- `opentask doctor`: a read-only diagnosis of the database location and mode, schema version, installed skills, effective identity and active claims, with `--json` and a non-zero exit when something fails.
- Orphan-claim cleanup: `opentask reap` now also releases active claims whose worktree no longer exists, returning the task to the queue with a `claim.released` event (`reason: worktree_missing`). Agents cannot trigger it.
- Verify at submit (V0.4, ADR 0012): `submit` runs `verify_cmd` in the holder's worktree and stores evidence (status, exit code, output tail, commit sha) on the task and event. A failing check rejects `submit` with `E_VERIFY_FAILED`; `--no-verify`/`--with-deps`, `verifyGate`, and a `skipped`/`none` state are supported. The human still decides on `review`.
- `opentask hook install`: optional pre-commit hook (`opentask hook check`) that rejects commits by an agent touching files outside its claim scope; humans always pass.
- `opentask work <id>`: creates a git worktree and branch, claims the task for the agent that will work there, and prints how to start. If git fails, the claim is released again so no task stays locked.
- Structured handoff: `opentask agent handoff <id>` (and the MCP `handoff` tool) stores done, remaining, decisions, watch-out, files, verify and branch per claim. It is shown on `agent show` and on the next claim, so a second agent can continue from it alone.
- Contract snapshot and diff: releasing a claim stores its contract; the next claim reports `contractDiff`, the fields that changed since.
- Markdown plans: `opentask export [id]` writes the board (or one subtree) as readable markdown, and `opentask import <file> [--approve]` creates drafts from it, mapping `OT-<n>` refs inside the file.
- `opentask edit --parent <id|none>` re-parents a task, refusing cycles and self-parenting.

### Not yet implemented

TUI board (V0.5). See `docs/ROADMAP.md`.
