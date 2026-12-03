import path from 'node:path';
import { agentActor, type Actor } from '../core/actor.js';

/**
 * Work out who an agent is.
 *   OPENTASK_AGENT     explicit name, for example "opencode#1"
 *   OPENTASK_PROVIDER  explicit provider; otherwise taken from the name's prefix
 * Without OPENTASK_AGENT the name is "<provider>@<worktree folder>", which is stable per worktree.
 * Two agents in one worktree must set OPENTASK_AGENT, or they will look like one agent.
 */
export function resolveAgentActor(env: NodeJS.ProcessEnv, worktreeRoot: string): Actor {
  const named = env.OPENTASK_AGENT?.trim();
  const prefix = named ? /^([a-z0-9-]+)[#@:]/i.exec(named)?.[1] : undefined;
  const provider = env.OPENTASK_PROVIDER?.trim() || prefix?.toLowerCase() || 'agent';
  const id = named || `${provider}@${path.basename(worktreeRoot)}`;
  return agentActor(id, provider);
}
