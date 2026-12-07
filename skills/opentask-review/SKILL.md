---
name: opentask-review
description: Review work submitted to OpenTask: prepare an evidence-based review for a human, or decide as a peer when `opentask agent reviews` lists the task. Use when asked to check, audit, review or summarize submitted work.
---

# Reviewing submitted work

A task in `review` is waiting for a decision. Who may decide depends on the task's **review policy**, which only a human sets:

- `human` (default) and `self`: a human decides. You prepare the review and give it to the user. You do not decide. OpenTask refuses `approve`, `reject` and `done` from an agent session on these tasks. Do not try to get around that.
- `peer`: another agent decides. If `opentask agent reviews` lists the task, you may decide it with `opentask agent review <id> approve|reject -m "<what you checked and found>"`. You are never offered your own work, nor a task you ever worked on. A comment is required. A human can still overrule you, and after three sent-back rounds the task goes to a human. Nobody assigns a peer review and you need no claim: check `opentask agent reviews` after each submit and before you take new work. If another agent decides the task first you get `E_INVALID_TRANSITION`; move on.

Either way the procedure is the same. The only difference is what you do at the end.

## Procedure

1. **Read the contract.** `opentask show <id>` (or `opentask agent show <id>`). Note the objective, the file scope, the constraints and every acceptance criterion.
2. **Read what the agent said.** The submit message and notes are in the task's recent events. Treat them as claims to check, not as facts.
3. **Look at what changed.** Use `git log` and `git diff` limited to the task's file scope. Note any change outside the declared scope. That is the first thing a reviewer wants to know. `opentask hook check` reports staged files outside scope; scope stays advisory.
4. **Read the stored evidence.** `opentask show <id>` shows `evidence`: the verify command, exit code, commit sha and last output captured at submit. Treat it as support, not proof. **Still run the verify command yourself** in the task's worktree. Record the command, the exit status and the last lines of output. Do not rely on the agent's report of a pass.
5. **Check each acceptance criterion** against the code or the test output. For each one write: met, not met, or cannot tell, and the evidence.
6. **Look for what the criteria do not cover**: missing error handling, secrets in the diff, tests that cannot fail, deleted tests, TODOs left in.

## Output

For `human` and `self` tasks, write the review in this shape and give it to the user. For a `peer` task, write the same thing as your `-m` comment, shorter, then decide:

```
Task: OT-<id> <title>
Verdict: ready to approve | needs changes | cannot tell
Verify: <command> -> <pass/fail>, <one-line evidence>
Scope: <inside the declared scope | outside: list the files>
Criteria:
  - <criterion>: met | not met | cannot tell. <evidence>
Concerns:
  - <anything the human should look at, most serious first>
Suggested rejection comment (only if needs changes):
  <text the human can paste into: opentask review <id> reject -m "...">
```

"Ready to approve" means you found nothing wrong, not that the work is correct. Say what you did not check.

## Do not

- Do not run `opentask review`, `approve`, `reject`, `reopen` or `cancel` (the human versions). The only decision you may make is `opentask agent review` on a task that `opentask agent reviews` lists.
- Do not approve a peer task whose checks failed or were skipped, or that you could not verify yourself. OpenTask refuses approval after a failed or skipped check; send it back with the reason instead.
- Do not approve to be agreeable. A rejection with a clear reason is a good review; a rubber stamp is not.
- Do not fix the code you are reviewing. A reviewer who edits has stopped reviewing. If a fix is needed, put it in the concerns.
- Do not pass a task because the agent's message sounds confident.
