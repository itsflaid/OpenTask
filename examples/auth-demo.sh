#!/usr/bin/env bash
# The "Implement Authentication System" workflow from docs/PRD.md, run end to end.
# Creates a throwaway git repo with two worktrees and plays three roles: a human and two agents.
#
#   ./examples/auth-demo.sh            uses `opentask` from PATH
#   OPENTASK="node dist/cli/index.js" ./examples/auth-demo.sh
set -euo pipefail

OT=${OPENTASK:-opentask}
DEMO=$(mktemp -d)
trap 'rm -rf "$DEMO"' EXIT

export NO_COLOR=1
export OPENTASK_ALLOW_NONINTERACTIVE=1   # lets this script act as the human

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
human()  { (cd "$DEMO/main" && env -u OPENTASK_AGENT $OT "$@"); }
agent1() { (cd "$DEMO/main" && OPENTASK_AGENT=opencode#1 $OT agent "$@"); }
agent2() { (cd "$DEMO/second" && OPENTASK_AGENT=claude $OT agent "$@"); }
id_of()  { grep -o 'OT-[0-9][0-9]*' | head -1 | cut -d- -f2; }   # first id on the line, not the last

mkdir -p "$DEMO/main" && cd "$DEMO/main"
git init -q -b main
git -c user.email=demo@example.com -c user.name=demo commit -q --allow-empty -m init
git worktree add -q -b feature "$DEMO/second"

say "Human sets up the project and plans the work"
human init --no-skills >/dev/null
PARENT=$(human add "Implement Authentication System" | id_of)
SCHEMA=$(human add "Database schema"  --parent "$PARENT" --files "db/**" \
           --accept "users has a unique email" --verify "pnpm test db" | id_of)
API=$(human add "Authentication API" --parent "$PARENT" --files "src/api/auth/**" --after "$SCHEMA" \
           --accept "login returns a token" | id_of)
UI=$(human add "Login UI" --parent "$PARENT" --files "src/ui/login/**" --after "$API" | id_of)
human add "Integration tests" --parent "$PARENT" --files "tests/integration/**" \
      --after "$API" --after "$UI" >/dev/null
human list

say "Only the schema is ready. The rest waits on dependencies"
agent2 ready

say "claude tries to jump ahead to the API. Refused"
agent2 claim "$API" --files "src/api/auth/**" || true

say "opencode#1 takes the schema. claude tries the same task. Refused"
agent1 claim "$SCHEMA" --files "db/**"
agent2 claim "$SCHEMA" --files "db/**" || true

say "opencode#1 works, then hands over for review"
agent1 note "$SCHEMA" "users and sessions tables, migration written"
agent1 submit "$SCHEMA" -m "pnpm test db: 14 passed"

say "The agent cannot approve its own work"
(cd "$DEMO/main" && OPENTASK_AGENT=opencode#1 $OT approve "$SCHEMA") || true

say "Human reviews and approves. The API becomes ready"
human review "$SCHEMA" approve -m "looks right"
agent2 ready

say "claude takes the API, in the other worktree"
agent2 claim "$API" --files "src/api/auth/**"

say "A new agent session loses its context and asks what it holds"
agent2 mine

say "Final board"
human list
human log -n 8
