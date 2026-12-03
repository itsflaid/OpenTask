export type ActorKind = 'human' | 'agent' | 'system';

/**
 * Who performs an action. The kind is declared by the interface, not authenticated:
 * see docs/PERMISSIONS.md for what that does and does not protect against.
 */
export interface Actor {
  kind: ActorKind;
  id: string;
  /** opencode, claude-code, codex, gemini, ... */
  provider?: string;
}

export const HUMAN: Actor = { kind: 'human', id: 'human', provider: 'human' };
export const SYSTEM: Actor = { kind: 'system', id: 'system', provider: 'system' };

export function agentActor(id: string, provider = 'agent'): Actor {
  return { kind: 'agent', id, provider };
}

/** Compact reference stored in the database, for example "agent:opencode#1". */
export function actorRef(actor: Actor): string {
  return actor.kind === 'agent' ? `agent:${actor.id}` : actor.kind;
}
