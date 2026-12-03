# Developing OpenTask with OpenTask

**Agents: read this before you touch anything.** This repository is built by several agents at the same time, and OpenTask coordinates them. If you were started with `OPENTASK_AGENT` set, you are one of those agents. **Other instances of your own tool (for example another OpenCode) are working on this repository right now, in other worktrees, and they do not share your context.** Humans: setup is at the end.

## First five minutes

```bash
opentask agent whoami      # your name, for example opencode#1. If it looks wrong, stop and tell the human
opentask agent mine        # tasks you already hold. If one is listed, you are resuming: skip to "Work"
opentask agents            # who else is working, and on which task
opentask list              # the whole board
opentask agent ready       # what you may take, highest priority first
```

Run `opentask agents` and `opentask list` again before you claim anything, and whenever a claim is refused. The board is the only way you know what the others are doing. If `ready` is empty, say so and stop. Do not invent work.

## Rules

1. **Hold a task before you edit anything.** `opentask agent claim <id> --files "<glob>"`, with a narrow scope. Never edit a file another agent's task lists. A refusal (`E_SCOPE_CONFLICT`, `E_CLAIMED`, `E_NOT_READY`) means take another task, not work around it.
2. **Stay in your own worktree and branch.** Never edit the main checkout or another agent's worktree. Commit on your branch as you go, with messages like `OT-12: short description`.
3. **Never merge into `main`, never push, never rebase a branch that is not yours.** The human merges. Before each new task, bring your branch up to date: `git merge main`.
4. **Use the installed `opentask` for every coordination command**, never `pnpm dev`, `tsx src/cli/index.ts` or `node dist/...` from your worktree. You may be editing the engine; a half-finished engine must not run the board the others depend on.
5. **Never run the in-development CLI against the real board.** To try your changes by hand, point it at a throwaway database: `OPENTASK_DB=$(mktemp -d)/try.db pnpm dev -- list`. Any command, even a read, migrates the database it opens. If your branch adds a migration and touches the real board, the installed copy will refuse the database (`E_SCHEMA_TOO_NEW`) and every agent is locked out. The tests already use temporary databases; manual runs are on you.
6. **Note as you go.** `opentask agent note <id> "<what you did, what is next>"` after each meaningful step. It keeps your lease alive. After 30 minutes without a note, another agent may take the task.
7. **To tell another agent something**, you cannot write on a task you do not hold. Create a draft addressed to them (`opentask agent add "for opencode#2: <title>" -d "<message>"`), or tell the human. There is no inbox: the other agent sees it only when it runs `opentask list`, so **run `opentask list` after every task and look for drafts addressed to you** (title starting `for <your name>:`). Do not assume the other agent has read your notes.
8. **Only a human approves, rejects, cancels, reopens or marks done.** Do not try. Do not change the scope, contract or dependencies of tasks you did not create. Anything you add with `opentask agent add` is a draft until a human approves it.
9. **Never leave a task claimed and walk away.** Finished: submit. Stopping early: write the structured handoff (`opentask agent handoff <id> --done ... --remaining ... --watch-out ...`), then `opentask agent release <id> -m "<one line>"` (see `skills/opentask-handoff/SKILL.md`). Stuck on something outside the repo: `opentask agent block <id> -m "<what you need>"`.

## Work

1. `opentask agent show <id>`: read the contract, the acceptance criteria, the last handoff and the notes. If the claim said `taken over from ...`, read the handoff and any `contractDiff` first.
2. Before touching `src/core` or `src/db`, read `.claude/skills/dev-engine-invariants/SKILL.md`. Adding a command: `dev-add-command`. Changing the schema: `dev-add-migration`.
3. Do the work. Write tests for new behavior and for the nearest way it could be abused.
4. **Verify with `pnpm check`** (typecheck and all tests) unless the task names another command. It must pass in your worktree. Vitest alone does not typecheck.
5. Submit: `opentask agent submit <id> -m "<summary>. pnpm check: <the tests-passed line>. CHANGELOG: <one line>"`.

## Files that cause collisions

`src/core/engine.ts`, `src/cli/index.ts`, `package.json`, `pnpm-lock.yaml`, `CHANGELOG.md`, `docs/ROADMAP.md`.

- Two tasks that both list one of these cannot run at once. That is correct: take another task.
- **Do not edit `CHANGELOG.md`.** Put the changelog line in your submit message and the human applies it at merge. (This overrides the changelog item in the `dev-*` checklists while several agents are active.)
- **Do not add a dependency** unless your task's contract says so. A new runtime dependency needs an ADR and human approval (`AGENTS.md`). If you need one, block the task and say which and why.
- Edit `pnpm-lock.yaml` only through `pnpm`, never by hand.

## If something is wrong

| Situation | Do this |
|---|---|
| `opentask` not found or the board looks broken | Stop. Tell the human. Do not try to repair the database or reinstall it yourself |
| `E_NOT_OWNER` on your own task | Your lease ran out and someone took over. Stop editing at once; run `opentask agent mine`; read `skills/opentask-recovery/SKILL.md` |
| You find a bug outside your scope | Do not fix it. `opentask agent add "<bug>" -d "<where and how to reproduce>"` |
| Your task turns out much bigger | Do not widen it. Propose follow-up drafts and submit what is done, or release with a handoff |
| `pnpm check` fails on something you did not touch | Run it on `main` to see if it already fails. If so, note it and add a draft. Do not submit a red result without saying so |

---

## For the human: setup (agents skip this)

You need Node 22.13 or newer, pnpm and git. Do this once, from the unzipped `opentask/` folder.

```bash
# 1. a repository, because worktrees need one
git init -q -b main && git add -A && git commit -qm "scaffold"

# 2. build, then install a STABLE COPY of opentask for coordination
pnpm install && pnpm check && pnpm build
npm pack                                  # writes opentask-0.0.1.tgz
npm install -g ./opentask-0.0.1.tgz       # a copy: later edits to this folder cannot break it
rm opentask-0.0.1.tgz
opentask --version

# 3. set up the board in this repo (database, AGENTS.md block, agent skills)
opentask init                             # in a real terminal. In a script: OPENTASK_ALLOW_NONINTERACTIVE=1 opentask init
git add -A && git commit -qm "opentask init"   # worktrees branch from here, so they get the skills and the AGENTS.md block

# 4. one worktree per agent
git worktree add ../opentask-oc1 -b oc1
git worktree add ../opentask-oc2 -b oc2
(cd ../opentask-oc1 && pnpm install)
(cd ../opentask-oc2 && pnpm install)
```

Why a copy: `npm link` points at this folder, so a half-edited `dist/` would run the board. The installed copy changes only when you reinstall it.

Create the work. Two honest scopes that do not overlap (examples, write your own):

```bash
opentask add "MCP server with the nine agent tools" -p 1 \
  --files "src/mcp/**" --files "tests/mcp.test.ts" --files "package.json" --files "pnpm-lock.yaml" \
  --verify "pnpm check" \
  --accept "tools mirror docs/MCP-SPEC.md" --accept "no tool can approve, cancel or mark done" \
  -d "Adding @modelcontextprotocol/sdk is approved for this task. Write the ADR."
opentask add "Release claims whose worktree was deleted" -p 2 \
  --files "src/core/engine.ts" --files "tests/lifecycle.test.ts" \
  --verify "pnpm check" \
  --accept "a human command returns such a claim to the queue"
opentask list
```

Start the agents, each in its own terminal, **with the name set at launch**:

```bash
cd ../opentask-oc1 && OPENTASK_AGENT=opencode#1 opencode
cd ../opentask-oc2 && OPENTASK_AGENT=opencode#2 opencode
```

First message to each:

> Read docs/DEV-WORKFLOW.md and follow it exactly. Run the first-five-minutes commands, then take the highest-priority ready task.

Day to day, in your own terminal (not inside an agent):

```bash
opentask list                      # the board
opentask agents                    # who holds what
opentask log                       # recent activity
opentask review <id> approve       # or: reject -m "why"
git merge --no-ff oc1              # in the main checkout, after you approve
opentask release <id>              # take a task from an agent
```

After merging changes under `src/`, refresh the stable copy: `pnpm build && npm pack && npm install -g ./opentask-*.tgz && rm opentask-*.tgz`. Add the changelog lines from the submit messages to `CHANGELOG.md` yourself.
