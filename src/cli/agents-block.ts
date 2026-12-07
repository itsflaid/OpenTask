export const BLOCK_BEGIN = '<!-- opentask:begin -->';
export const BLOCK_END = '<!-- opentask:end -->';

/**
 * The instructions `opentask init --agents-md` writes into a project's AGENTS.md.
 * templates/agents-block.md must stay identical; a test checks it.
 */
export const AGENTS_BLOCK = `${BLOCK_BEGIN}
## OpenTask coordination

This repository coordinates work between several coding agents with OpenTask. Task state lives outside git. Use the CLI and never edit the database.

Identity: the human starts you with \`OPENTASK_AGENT\` set (for example \`OPENTASK_AGENT=opencode#1\`). Check with \`opentask agent whoami\`. If you were given a name but \`whoami\` shows another, put \`--as <name>\` right after \`agent\` in every command. Do not rely on \`export\` inside your session.

Workflow:
1. \`opentask agent ready\` lists the tasks you may take, highest priority first.
2. \`opentask agent claim <id> --files "<glob>" ...\` takes a task and declares the files you will edit. On \`E_CLAIMED\`, \`E_NOT_READY\` or \`E_SCOPE_CONFLICT\`, pick another task. Never edit files claimed by another task.
3. \`opentask agent show <id>\` prints the contract. Stay inside its scope.
4. \`opentask agent note <id> "<progress>"\` after each meaningful step. It renews your lease. If the reply says \`contractChanged: true\`, read the contract again.
5. Blocked: \`opentask agent block <id> -m "<reason>"\`. Stopping early: write the structured handoff with \`opentask agent handoff <id> --done "<what works>" --remaining "<what is left>" --watch-out "<trap>"\`, then \`opentask agent release <id> -m "<state of the work>"\`.
6. Finished: \`opentask agent submit <id> -m "<summary and evidence>"\`. OpenTask runs the task's verify command itself in your worktree and **blocks submit with \`E_VERIFY_FAILED\` if it fails**; run it yourself first, fix before submitting. \`--no-verify\` skips it. If the task asks for a self-review, add \`--self-review "<what you checked against each acceptance criterion>"\`; submit refuses without it.
7. Reviewing is part of the job. Run \`opentask agent reviews\` after each submit and before you take new work from \`ready\`. It lists work by other agents that the human opened to peer review (never your own, never a task you worked on). If it lists a task, review it first: read its contract, run its verify command, then \`opentask agent review <id> approve|reject -m "<what you checked and found>"\`. A comment is required. You need no claim to review; if another agent decides the task first you get \`E_INVALID_TRANSITION\`, so move on. Nothing listed: continue with \`ready\`.
8. Git: commit with the git identity as it is configured; never run \`git config user.*\` or pass \`--author\`. Keep subjects short, imperative and plain. Do not put a task id or your agent name in a commit subject or a branch name. If you want the link, add \`Task: OT-<id>\` and \`Agent: <name>\` lines to the commit body. Never push or merge.

Rules: a human marks work done, or another agent only when the human chose peer review for that task. Do not change the scope, contract or dependencies of tasks you did not create. Tasks you add with \`opentask agent add\` start as drafts until a human approves them.
${BLOCK_END}
`;
