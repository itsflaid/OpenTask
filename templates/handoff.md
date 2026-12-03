# Handoff template

Write this when you stop before a task is finished. It is all the next agent will have. Skip a line only when it has nothing to say.

```
Done:       <what is finished and working, and where it lives>
Remaining:  <what is left, in the order you would do it>
Decisions:  <choices you made and why, so they are not reopened by accident>
Watch out:  <traps: a flaky test, an odd API behavior, a file that looks unused but is not>
Files:      <files you changed or created>
Verify:     <the exact command and what a pass looks like>
Branch:     <branch or stash name, if any>
```

As a command (one line per field works; use `$'...'` for newlines):

```bash
opentask agent release 3 -m $'Done: login endpoint and token signing (src/api/auth/login.ts)\nRemaining: refresh rotation, then rate limit\nDecisions: JWT, 15 min expiry, per the contract\nWatch out: tests/auth/clock.test.ts is flaky near midnight UTC\nFiles: src/api/auth/login.ts, tests/auth/login.test.ts\nVerify: pnpm test auth (9 pass, 3 pending)\nBranch: oc1'
```

Bad handoffs: "mostly done", "see code", "continued work".
