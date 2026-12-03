---
name: opentask-recovery
description: Recover your place after a restart, crash, context reset or lost lease when working with OpenTask. Use when you resume a session, are unsure what you hold, or an OpenTask command says E_NOT_OWNER or lease expired.
---

# Finding your place again

Your memory of a session can disappear: the context fills up, the terminal closes, the machine sleeps. OpenTask keeps the state. This skill is how you read it back.

## After a restart or context reset

1. `opentask agent whoami` shows the identity this process uses. If it is not the name you used before, you will not find your old tasks. Use the earlier name with `--as <name>` (the user can tell you, or `opentask agents` lists the names in use).
2. `opentask agent mine` lists every task you hold. A `lease expired` marker means your time ran out but nobody has taken the task, so you can still carry on.
3. For each task: `opentask agent show <id>` and read the notes. They are your own earlier progress.
4. Run `git status` and `git diff` over the task's file scope to see what is already on disk.
5. Write a note: `opentask agent note <id> "resumed; <where I think I am>"`. This renews the lease.
6. Continue the loop in the `opentask-worker` skill.

## When a command says you lost the task

`E_NOT_OWNER` means another agent holds it now, or your lease expired and the task went back to the queue.

- **Stop editing the files in that task's scope at once.** Someone else may be working there.
- Run `opentask agent mine` to confirm what you still hold.
- Do not try to merge your changes into the other agent's work. Tell the user which task you lost and what uncommitted work you have, and let them decide.
- If the task is back in the queue and unclaimed, you may claim it again. Treat it as a fresh start: read the notes, verify the current state, and note that you re-claimed it.

## Avoiding it

- Write a note after every meaningful step. It is progress tracking and it keeps the lease alive.
- For work that runs a long time without notes (a slow build, a big test run), claim with a longer lease: `opentask agent claim <id> --lease 2h`.
- If you know you are about to stop, release with a handoff instead of letting the lease run out. See `opentask-handoff`.

## Things you must not do

- Do not clear another agent's claim. Only a human may take a task from an agent.
- Do not re-create a task because you cannot find it. Use `opentask list`, which shows all tasks.
- Do not delete or edit OpenTask's database to "reset" state.
