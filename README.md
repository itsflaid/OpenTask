# OpenTask

[![npm version](https://img.shields.io/npm/v/opentask.svg)](https://www.npmjs.com/package/opentask)

**A local-first coordination board for multiple AI coding agents working in one repository.**

Run OpenCode, Claude Code, Codex, Gemini CLI or Antigravity side by side on one repository, and keep them from taking the same task, editing the same files, losing context when a session dies, or declaring their own work done.

```
$ opentask list
◆ OpenTask  ▰▰▰▱▱▱▱▱▱▱▱▱ 1/4 done  0 ready · 1 agent

◐ OT-1 Implement Authentication System  1/4
  ├─ ✓ OT-2 Database schema
  ├─ ◐ OT-3 Authentication API  claude 30:00
  ├─ ○ OT-4 Login UI  ← OT-3
  └─ ○ OT-5 Integration tests  ← OT-3 OT-4
```

One CLI, one SQLite file per repository. No server, no account, no daemon.

## Without and with OpenTask

| Step | Without OpenTask | With OpenTask |
|---|---|---|
| Split the work | Every agent keeps its own todo; you reconcile them by hand | One task tree in one file, shared by every agent and by you |
| Start agents | You brief each agent and hope the briefs agree | `opentask work` gives each agent a worktree, branch and claim in one step |
| Pick a task | Two agents can pick the same task | `ready` hides blocked tasks; `claim` is atomic, exactly one wins |
| Edit files | Nobody knows which files another agent is touching | Each claim declares a file scope; overlapping claims are refused |
| Session dies | Half-done work and context are lost | The lease expires, the task returns to the queue; notes and handoff remain |
| Finish | The agent says "done"; you find out during review | `submit` runs the verify command and stores evidence; only you approve |

Start with one agent and the board is still useful. Add a second and the difference is not speed, it is not stepping on each other.

## Status

Early. The engine and CLI work and are tested. Several planned interfaces are not built yet.

| Area | Status |
|---|---|
| Tasks, hierarchy, dependencies, computed readiness | working |
| Atomic claims, leases, recovery of abandoned work, file scopes | working, tested across real processes |
| Human and agent permissions, draft proposals, review gate | working |
| `opentask init` (AGENTS.md block, agent skills) | working |
| MCP server (`opentask mcp`, ten agent tools) | working |
| `opentask doctor`, orphan-claim cleanup via `reap` | working |
| `opentask work`: worktree, branch and claim in one step | working |
| Structured handoff, contract snapshot and diff | working |
| Markdown export and import of plans | working |
| Running the verify command and keeping evidence | working (V0.4, ADR 0012) |
| Interactive TUI board (`opentask board`): every human action, live refresh | working (V0.5, ADR 0013, design in `docs/DESIGN-TUI.md`) |

Published on npm as `opentask`. The full test suite passes on Windows (Node 26.13, git 2.47); macOS is untested and there is no CI yet.

## Requirements

Node.js 22.13 or newer. SQLite comes from Node itself (`node:sqlite`), so there is no native build step. Git is recommended: inside a repository, every worktree shares one database.

## Install

```bash
npm install -g opentask
```

From source:

```bash
pnpm install
pnpm build
npm link            # puts `opentask` on your PATH
```

## Quick start

```bash
cd your-repo
opentask init       # database, an OpenTask block in AGENTS.md, skills for your agents

opentask add "Database schema" --files "db/**" --verify "pnpm test db"
opentask add "Authentication API" --files "src/api/auth/**" --after 1
opentask list
```

Start each agent in its own git worktree, with a name:

```bash
opentask work 1 --as opencode#1     # worktree, branch (feat/<title>) and claim in one step
(cd ../your-repo-ot1 && OPENTASK_AGENT=opencode#1 opencode)
```

Or make the worktree yourself:

```bash
git worktree add ../your-repo-a -b a
(cd ../your-repo-a && OPENTASK_AGENT=opencode#1 opencode)
```

The agents read the instructions that `init` wrote and take it from there:

```bash
opentask agent ready
opentask agent claim 1 --files "db/**"
opentask agent note 1 "tables written, migration next"
opentask agent submit 1 -m "pnpm test db: 14 passed"   # OpenTask runs `--verify` itself and blocks on failure
```

You review from your own terminal:

```bash
opentask review 1 approve        # or: reject -m "missing the sessions table"
```

A complete scripted run of this flow, with two worktrees: `examples/auth-demo.sh`.

## How it works

- **Tasks** form a tree and can depend on each other. A task is *ready* only when its dependencies are done and nobody holds it. Readiness is computed, never stored.
- **Claims** are atomic. When several processes race for one task, exactly one wins. A claim carries a **lease** that every progress note renews, and a **file scope** that must not overlap another active claim.
- **Abandoned work** returns to the queue when its lease runs out. There is no background process: recovery happens when someone claims or reads the queue.
- **Agents propose, humans decide.** Agents can add drafts, take ready tasks, report progress and blockers, and submit. Only a human approves drafts, accepts or rejects reviews, cancels, reopens, or takes a task away. `submit` runs the task's verify command and stores evidence, but a human still decides.
- **Every change is an event**, so the history of who did what, and what was handed over, is always there.

Details: `docs/ARCHITECTURE.md`, `docs/COORDINATION.md`, `docs/PERMISSIONS.md`.

## Commands

Human (run these in your own terminal):

| Command | Purpose |
|---|---|
| `init` | Set up database, AGENTS.md block and skills |
| `add`, `edit`, `dep add\|rm` | Create and shape tasks (`edit --parent` moves one) |
| `list`, `show`, `ready`, `agents` | Look at the board |
| `log [--agent a] [--since 2h] [--until d] [--type t] [--task id]` | Recent activity, filtered |
| `history <id> [--tree]` | Who held a task and for how long, every review, and every event in order |
| `add/edit --review human\|peer\|self` | Who decides when work is submitted (default human) |
| `agent reviews`, `agent review <id> approve\|reject -m` | Peer review: list and decide another agent's work, only on tasks a human opened to it |
| `approve [-r]` | Approve agent drafts |
| `review <id> approve\|reject` | Decide on submitted work |
| `release`, `unblock`, `cancel`, `reopen` | Take control |
| `work <id>` | Create a worktree and branch, claim the task, print the next step |
| `export [id]`, `import <file>` | Move a plan in and out as markdown (import creates drafts unless `--approve`) |
| `reap` | Return tasks with an expired lease to the queue, and release claims whose worktree is gone |
| `hook install`, `hook check`, `hook message` | Optional git hooks: `pre-commit` rejects commits outside your claim scope; `commit-msg` rejects agent commits whose subject or branch carries a task id or agent name |
| `board` | Interactive terminal board with every human action (`board --once` prints one frame) |
| `doctor` | Diagnose the database, schema, skills, identity and active claims (read-only) |

Agent (`opentask agent ...`): `whoami`, `ready`, `mine`, `show`, `claim`, `note`, `handoff`, `release`, `block`, `submit`, `add`. Every command accepts `--json`.

MCP: `opentask mcp` starts a stdio server that exposes the same ten agent commands, with identity taken from `OPENTASK_AGENT` (see `docs/MCP-SPEC.md`).

Environment: `OPENTASK_AGENT` (agent name, set when launching the agent), `OPENTASK_DB` (database path), `NO_COLOR`, `OPENTASK_ASCII`.

## Agent skills

`opentask init` installs five skills into `.claude/skills` and `.agents/skills`, which together cover Claude Code, OpenCode, Codex, Gemini CLI and Antigravity (`docs/AGENT-SETUP.md`):

| Skill | For |
|---|---|
| `opentask-worker` | Taking and finishing tasks |
| `opentask-planner` | Breaking a goal into drafts for you to approve |
| `opentask-handoff` | Handing half-done work to the next agent |
| `opentask-review` | Preparing evidence so you can review quickly |
| `opentask-recovery` | Finding their place again after a restart |

## What it does not do

OpenTask coordinates agents; it does not start, stop or control them. It does not authenticate them either: the human-only commands guard against an eager agent, not a determined one (`docs/PERMISSIONS.md`). File scopes are advisory; one worktree per agent is the real isolation. There is no web dashboard, cloud sync or cross-machine coordination.

## Documentation

Design documents are in Indonesian, with English technical terms.

| Document | Contents |
|---|---|
| `docs/PRD.md` | Product requirements, scope, MVP criteria |
| `docs/ANALISIS-PRODUK.md` | Critical evaluation of the idea and alternatives |
| `docs/ARCHITECTURE.md` | Layers, storage, concurrency |
| `docs/DOMAIN-MODEL.md` | Entities, states, readiness, contracts |
| `docs/COORDINATION.md` | Identity, claims, leases, scopes, handoff, failure scenarios |
| `docs/PERMISSIONS.md` | Who may do what, and the limits of the guard |
| `docs/DESIGN-TUI.md` | Theme and TUI design |
| `docs/MCP-SPEC.md` | MCP server (ten agent tools over stdio) |
| `docs/AGENT-SETUP.md` | Setting up each agent |
| `docs/ROADMAP.md`, `docs/adr/` | Plan and decisions |

## Development

```bash
pnpm install
pnpm check          # typecheck and all tests
```

See `AGENTS.md` and `CONTRIBUTING.md`.

## License

MIT
