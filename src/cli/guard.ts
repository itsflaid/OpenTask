import { OpenTaskError } from '../shared/errors.js';

/**
 * Guard for commands that only a human should run (approve, review, cancel, reopen, ...).
 * This is a guardrail against an eager agent, not a security boundary: see docs/PERMISSIONS.md.
 *
 *  1. An agent session sets OPENTASK_AGENT, so a command run inside one is refused.
 *  2. Most agent harnesses have no interactive terminal, so a command without one is refused
 *     unless OPENTASK_ALLOW_NONINTERACTIVE=1 (scripts, CI, tests).
 */
export function gateHuman(
  env: NodeJS.ProcessEnv = process.env,
  stdinIsTTY: boolean = Boolean(process.stdin.isTTY),
): void {
  if (env.OPENTASK_AGENT) {
    throw new OpenTaskError(
      'E_FORBIDDEN',
      'this command is for humans, and OPENTASK_AGENT is set, so this looks like an agent session',
    );
  }
  if (!stdinIsTTY && env.OPENTASK_ALLOW_NONINTERACTIVE !== '1') {
    throw new OpenTaskError(
      'E_FORBIDDEN',
      'this command needs an interactive terminal (set OPENTASK_ALLOW_NONINTERACTIVE=1 for scripts)',
    );
  }
}
