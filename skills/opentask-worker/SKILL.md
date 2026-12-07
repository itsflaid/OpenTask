---
name: opentask-worker
description: Take and complete tasks in a repo coordinated by OpenTask. Use when asked to pick up, continue or finish a task, when AGENTS.md mentions OpenTask, or before editing files that other agents may be touching.
---

# Working a task with OpenTask

OpenTask is the shared task board for every agent and human working in this repository. It prevents two agents from taking the same task or editing the same files, and it keeps your progress when your session ends. You talk to it through the `opentask agent` commands.

## Before you start

1. Know who you are. The human starts you with `OPENTASK_AGENT` set, for example `opencode#1` or `claude`. Check with `opentask agent whoami`. If you were given a name and `whoami` shows another (often `agent@<folder>`), add `--as <name>` right after `agent` in every command: `opentask agent --as opencode#1 ready`. Do not rely on `export` inside the session, because your shell may not keep it between commands. Two agents in the same worktree must have different names.
2. Run `opentask agent mine`. If it lists a task, you already hold it (you are resuming). Skip to step 3 of the loop.

## The loop

1. **Find work.** First run `opentask agent reviews`: if it lists a task, review it before taking new work (see the `opentask-review` skill). Then `opentask agent ready` lists tasks you may take, highest priority first. A task that is not listed is waiting on a dependency, held by someone else, blocked, or not approved yet. Do not work on it.
2. **Claim it.** `opentask agent claim <id> --files "<glob>" --files "<glob>"`. List every file or folder you expect to edit. Be specific: `src/api/auth/**`, not `src/**`. A wider scope blocks other agents for no reason.
3. **Read the contract and the handoff.** `opentask agent show <id>` prints the objective, file scope, constraints, acceptance criteria, the last structured handoff and recent notes. If the claim output says `taken over from ...`, it also prints the previous agent's handoff and any `contractDiff`; read both before touching anything.
4. **Work inside the scope.** Edit only files you declared. If you need a file outside your scope, stop and read "When something goes wrong".
5. **Report progress.** `opentask agent note <id> "<what you finished, what is next>"` after each meaningful step. Every note renews your lease. A lease is 30 minutes by default, and a task whose lease runs out can be taken by another agent. If a note replies that the contract changed, run `opentask agent show <id>` again before continuing.
6. **Finish.** Only if you believe it passes: `opentask agent submit <id> -m "<what you did and the evidence>"`. **OpenTask runs the task's verify command itself in your worktree and rejects the submit with `E_VERIFY_FAILED` if it fails**; the evidence (exit code, output tail, commit sha) is stored. Run it yourself first, fix, then submit. The submit message still needs what you did. Submitting does not mark the task done: it goes to review. Who reviews depends on the task's review policy (`opentask agent show <id>` prints it): `human` (the default), `peer` (another agent, never you) or `self`. If it says `self`, submit also needs `--self-review "<what you checked against each acceptance criterion, one line each>"`; that is you checking your own work first, and a human still decides.
7. **Commit cleanly.** Use the git identity as configured (global config): never run `git config user.name`/`user.email` or pass `--author`. Write a short, imperative, plain subject (`Add cart schema`), no longer than 72 characters, with no task id (`OT-3`) and no agent name (`opencode#1`) in it, and the same for branch names (`feat/cart-schema`, not `ot-3`). The link to the task goes in the body: `Task: OT-3` and `Agent: opencode#1` on their own lines. If the repository installed the commit-msg hook (`opentask hook install`), a commit that breaks this is rejected with the subject to use instead. Never push or merge; the human does.

## When something goes wrong

| What you see | What it means | What to do |
|---|---|---|
| `E_CLAIMED` | Another agent holds it | Take another task from `ready` |
| `E_NOT_READY` | A dependency is not done | Take another task. Do not start the work anyway |
| `E_SCOPE_CONFLICT` | Your files overlap a task in progress | Narrow your `--files`, or take another task. The error names the holder |
| `E_NOT_ASSIGNED` | The task is reserved for another agent | Take another task |
| `E_NOT_OWNER` | You no longer hold it (lease expired and someone took over) | Stop editing. Run `opentask agent mine`. Do not try to merge your work in |
| `E_FORBIDDEN` | The action is for humans | Do not look for a workaround. Tell the user what you need |

**You need a file outside your scope.** Do not edit it. Run `opentask agent note <id> "need <file> because ..."` and ask the user, or `opentask agent block <id> -m "..."` if you cannot continue.

**The task is bigger than described.** Do not widen it on your own. Propose follow-up work with `opentask agent add "<title>" --parent <id> --accept "<criterion>"`. It stays a draft until a human approves it.

**You must stop before finishing.** Write the structured handoff first: `opentask agent handoff <id> --done "<what works>" --remaining "<what is left>" --watch-out "<trap>"`, then `opentask agent release <id> -m "<state of the work>"` (see the `opentask-handoff` skill for every field). Never leave a task claimed and walk away.

**You are blocked by something outside the repo** (missing key, unclear requirement, broken service): `opentask agent block <id> -m "<what you need>"`.

## Rules that do not bend

- A human marks work done, or another agent when the human chose peer review for that task. You never decide your own work. Never run `opentask approve`, `review`, `cancel`, `reopen`, `unblock` or `release` (the human versions). They will refuse you, and trying is noise.
- Never try to change a task's review policy. Only a human sets it.
- Never change the git identity and never push or merge.
- Do not edit the OpenTask database or its files by hand.
- Do not change the contract, scope or dependencies of a task you did not create.
- Do not claim a task "to reserve it". Claim only what you start now.
- If both `reviews` and `ready` are empty, say so and stop. Do not invent work.
