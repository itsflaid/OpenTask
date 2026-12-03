# Task contract template

Use this when you write a task by hand, or when you ask an agent to plan. Every field is optional; fill what removes ambiguity.

```
Title:        <imperative, specific: "Add refresh-token rotation to /auth/refresh">
Priority:     0 urgent | 1 high | 2 normal | 3 low
Depends on:   <task ids that must be done first, only real dependencies>

Objective:    <one paragraph: what is true when this is done, and why it matters>

Scope (files this task may edit):
  - src/api/auth/**
  - tests/auth/**

Inputs:       <what the agent reads: schema in db/schema.sql, API shape below>
Outputs:      <what it produces: endpoint, migration, types>

Constraints:
  - <technical limit: "no new dependencies", "must work on Node 22">

Interfaces:   <the agreed shape other tasks rely on>
  POST /auth/login   { email, password } -> { token, refreshToken }

Acceptance (each one checkable):
  - login returns a token for valid credentials
  - a wrong password returns 401 and no token
  - the refresh token is rotated on use

Verify:       pnpm test auth
Notes:        <anything the agent should know before starting>
```

As commands:

```bash
opentask add "Add refresh-token rotation" \
  --files "src/api/auth/**" --files "tests/auth/**" \
  --accept "login returns a token for valid credentials" \
  --accept "a wrong password returns 401 and no token" \
  --verify "pnpm test auth" \
  --after 2 -d "Rotate the refresh token on every use."
```

## Checklist

- One agent can finish it in about an hour.
- The scope does not overlap any task that can run at the same time.
- Every acceptance line can be answered yes or no by running something.
- Dependencies are real: the task cannot start without the other one.
