---
name: opentask-handoff
description: Hand a half-finished OpenTask task to the next agent without losing context, and pick one up correctly. Use when stopping before a task is done, when a session is ending, or when a claim says "taken over".
---

# Handing work over

The next agent has none of your context: not your plan, not what you tried, not why you chose an approach. What you write when you let go of a task is all they get. Write it for someone who is smart and has never seen this task.

## Giving a task up

When you must stop before the work is finished:

1. Make the files consistent. Do not leave the repo in a state that does not build, unless you say exactly that.
2. Commit or stash your work in a way you can name. Say which in the handoff.
3. Record the structured handoff for the claim you hold:

```
opentask agent handoff <id> \
  --done "<what is finished and working, with where it lives>" \
  --remaining "<what is left, in the order you would do it>" \
  --decision "<choice you made and why>" \
  --watch-out "<trap: flaky test, odd API behavior, a file that looks unused but is not>" \
  --files "<file you changed or created>" \
  --verify "<the exact command and what a pass looks like>" \
  --branch "<branch or stash name>"
```

`--decision`, `--watch-out` and `--files` can be repeated. Writing the handoff again only replaces the fields you pass, so refine it instead of retyping everything.

4. Then release with a one-line state:

```
opentask agent release <id> -m "<where the work stands>"
```

The handoff is shown by `opentask agent show <id>` and at the top of the next claim. The release message stays in the event log for extra context.

Skip a field only when it has nothing to say. Never write "see code" or "continued work". A handoff that says "mostly done" has told the next agent nothing.

If you are blocked and not just stopping, use `opentask agent block <id> -m "..."` instead. A block leaves the queue until a human clears it. A release goes straight back to the queue.

## Picking a task up

When `opentask agent claim` prints `taken over from <agent>`, and whenever `agent show` lists a handoff:

1. Run `opentask agent show <id>` and read the handoff and the recent notes, newest last. Claim also prints any `contractDiff`: fields a human changed since the previous release, so check those against the contract before you start.
2. Check the files in the handoff against the repo. Trust the repo over the notes if they disagree, and note the difference.
3. Start by running the verify command. You then know exactly where things stand.
4. Do not redo or rename what the previous agent did unless the contract requires it. Their decisions were made with context you do not have.
5. Write your first note early: "picked up from <agent>, verified <state>". It renews your lease and records that the handoff worked.

## When your lease expired and no one wrote a handoff

The previous agent crashed or went silent. There are no notes beyond what it wrote while working. Read the event history with `opentask agent show <id>`, look at the files in the task's scope with `git status` and `git diff`, and reconstruct the state from the repo. Say in your first note that you recovered from an expired lease, and what you found.
