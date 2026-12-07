# Changelog

All notable changes to OpenTask. Format follows [Keep a Changelog](https://keepachangelog.com/), versions follow [SemVer](https://semver.org/).

## [0.2.0] - 2026-12-07

### Added

- **Review policy** (ADR 0014). A human chooses per task who decides when work is submitted: `human` (the default, as before), `peer` (another agent) or `self` (the agent writes a self-review first, then a human decides). Set it with `opentask add --review peer`, `opentask edit <id> --review self` or the Review field on the board; subtasks inherit the parent's policy. Peer review is guarded: only a human sets the policy, an agent can never review its own work or a task it ever held, a comment is required, a failed or skipped check blocks approval, and after 3 sent-back rounds the task is handed to a human (`task.escalated`). A human can always overrule. New agent commands `opentask agent reviews` and `opentask agent review <id> approve|reject -m "..."` (MCP: `reviews`, `review`), and `submit --self-review`. Every decision is stored in a new `review` table and shown by `history`, `show` and the board.
- `opentask history <id> [--tree]`: the story of a task. Who held it, from when to when, how long, and why the claim ended, then every event in order. `--tree` includes subtasks.
- `opentask log` filters: `--agent`, `--since`, `--until` (`2h`, `3d`, `today`, `yesterday`, `2026-12-04`, `"2026-12-04 17:30"`) and `--type` (an event type prefix), combinable with `--task` and `-n`. `--agent` also finds system events that name the agent, such as an expired lease. Times show a date when the events span more than a day.
- **Agent git rules** (ADR 0015). Agents commit with the git identity as configured and keep task ids and agent names out of commit subjects and branch names; the link to the task belongs in the commit body (`Task: OT-3`, `Agent: opencode#1`). `opentask hook install` now also writes a `commit-msg` hook (`opentask hook message <file>`) that rejects an agent commit with a long or empty subject, a task id or agent name in the subject, or such a name in the branch, and says what to write instead. Humans always pass; merges, reverts, fixups and squashes are skipped.
- `opentask doctor` checks the git identity (warns when it is unset or when the repository overrides the global one), the hooks, and whether the current branch name carries a task id or agent name.

### Changed

- `opentask work` without `--branch` now names the branch after the task title (`feat/cart-api`, then `feat/cart-api-2` if taken) instead of `ot-<id>`.
- Schema version 4. Existing databases upgrade automatically and every existing task keeps the `human` policy. **A database that was upgraded cannot be opened by 0.1.0** (`E_SCHEMA_TOO_NEW`), so everyone working in one repository needs the same version.
- The AGENTS.md block and the `opentask-worker` and `opentask-review` skills describe self-review, peer review and the git rules. Run `opentask init` again to refresh them in a project.
- The AGENTS.md block and the `opentask-worker` and `opentask-review` skills now tell agents to check `opentask agent reviews` after each submit and before taking new work, and to review a listed task first. No claim is needed to review. Run `opentask init` again to refresh them in a project.

## [0.1.0] - 2026-12-04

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
- `opentask board` (V0.5, ADR 0013): an interactive terminal board built with Ink. Task tree with folding, search and filters; Detail, Agents and Activity panels; two columns on wide terminals and tabs on narrow ones. A person can create and edit tasks, approve proposals, review submitted work (approve, or send back with a comment), pause and unblock, cancel, reopen, take a task back from an agent, set dependencies, reserve a task for an agent and reap expired leases, all with the same engine and permissions as the CLI. It refreshes itself when another process writes to the database, honors `NO_COLOR` and `OPENTASK_ASCII`, and refuses to run inside an agent session. `opentask board --once [--width n --height n]` prints a single plain frame.
- `opentask edit --parent <id|none>` re-parents a task, refusing cycles and self-parenting.

### Not yet implemented

Task history views, review policies beyond "a human decides", and agent git conventions. See `docs/ROADMAP.md`.
