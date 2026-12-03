# Contributing

Thanks for helping. A few things make review quick.

## Setup

```bash
pnpm install
pnpm check
```

Node 22.13 or newer. There is no native build step.

## Before you open a pull request

- `pnpm check` passes. It runs the typecheck and all tests; Vitest alone does not typecheck.
- New behavior has a test, and so does the nearest way it could be abused.
- If you changed claiming, transactions or migrations, run `pnpm test tests/race.test.ts` too.
- Docs and `CHANGELOG.md` are updated.

## Shape of a good change

- Small and about one thing.
- The engine stays free of interface code. Anything that prints, parses arguments or speaks a protocol belongs in `src/cli`, `src/mcp` or `src/tui`.
- No new runtime dependency without an ADR (`docs/adr/`). Explain what it does that 30 lines of code would not.
- The agent-facing surface (`opentask agent ...`) stays small. Propose additions in an issue first.

## Scope

OpenTask coordinates agents; it does not run them. Web dashboards, cloud sync and auto-dispatch are out of scope for the MVP. See `docs/PRD.md` for the reasoning.

## Working with an AI agent on this repo

Point it at `AGENTS.md`. The skills in `.claude/skills/` (`dev-*`) encode the rules that matter most. They are mirrored to `.agents/skills/` for Codex, Gemini CLI, Antigravity and OpenCode: after editing one, run `pnpm sync-skills` (a test fails if the copies differ).
