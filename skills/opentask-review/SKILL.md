---
name: opentask-review
description: Prepare an evidence-based review of an OpenTask task in review, so a human can approve or reject quickly. Use when asked to check, audit or summarize submitted work. Never approves.
---

# Preparing a review

A task in `review` is waiting for a human decision. You help the human decide. You do not decide. Approving, rejecting and marking done are human actions, and OpenTask refuses them from an agent session. Do not try to get around that.

## Procedure

1. **Read the contract.** `opentask show <id>` (or `opentask agent show <id>`). Note the objective, the file scope, the constraints and every acceptance criterion.
2. **Read what the agent said.** The submit message and notes are in the task's recent events. Treat them as claims to check, not as facts.
3. **Look at what changed.** Use `git log` and `git diff` limited to the task's file scope. Note any change outside the declared scope. That is the first thing a reviewer wants to know. `opentask hook check` reports staged files outside scope; scope stays advisory.
4. **Read the stored evidence.** `opentask show <id>` shows `evidence`: the verify command, exit code, commit sha and last output captured at submit. Treat it as support, not proof. **Still run the verify command yourself** in the task's worktree. Record the command, the exit status and the last lines of output. Do not rely on the agent's report of a pass.
5. **Check each acceptance criterion** against the code or the test output. For each one write: met, not met, or cannot tell, and the evidence.
6. **Look for what the criteria do not cover**: missing error handling, secrets in the diff, tests that cannot fail, deleted tests, TODOs left in.

## Output

Write the review in this shape and give it to the user:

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

- Do not run `opentask review`, `approve`, `reject`, `reopen` or `cancel`.
- Do not fix the code you are reviewing. A reviewer who edits has stopped reviewing. If a fix is needed, put it in the concerns.
- Do not pass a task because the agent's message sounds confident.
