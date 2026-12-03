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
- `opentask mcp`: a stdio MCP server exposing the nine agent tools over the same engine, with Zod-validated inputs, `E_*` errors and identity only from `OPENTASK_AGENT`. Backed by `@modelcontextprotocol/sdk` (ADR 0011).
- `opentask doctor`: a read-only diagnosis of the database location and mode, schema version, installed skills, effective identity and active claims, with `--json` and a non-zero exit when something fails.
- Orphan-claim cleanup: `opentask reap` now also releases active claims whose worktree no longer exists, returning the task to the queue with a `claim.released` event (`reason: worktree_missing`). Agents cannot trigger it.

### Not yet implemented

Structured handoff and markdown export (V0.3), verify command runner and evidence (V0.4), TUI board (V0.5). See `docs/ROADMAP.md`.
