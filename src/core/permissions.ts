import { OpenTaskError } from '../shared/errors.js';
import { actorRef, type Actor } from './actor.js';
import type { TaskStatus } from './types.js';

export type Action =
  | 'task.read'
  | 'task.create'
  | 'task.edit'
  | 'task.approve'
  | 'task.cancel'
  | 'task.reopen'
  | 'task.claim'
  | 'task.touch'
  | 'task.release'
  | 'task.handoff'
  | 'task.block'
  | 'task.unblock'
  | 'task.submit'
  | 'task.review'
  | 'task.peer_review'
  | 'task.policy'
  | 'dependency.edit'
  | 'claim.force_release'
  | 'claim.reap';

export interface PermissionContext {
  task?: { createdBy: string; status: TaskStatus };
  /** The actor holds the active claim on the task. */
  ownsClaim?: boolean;
}

/** The permission matrix. docs/PERMISSIONS.md is the readable version of this function. */
export function can(actor: Actor, action: Action, ctx: PermissionContext = {}): boolean {
  switch (actor.kind) {
    case 'human':
      return action !== 'claim.reap';
    case 'system':
      return action === 'claim.reap' || action === 'task.read';
    case 'agent':
      switch (action) {
        case 'task.read':
        case 'task.create':
        case 'task.claim':
        case 'task.peer_review': // which tasks, is decided by the engine (policy, author, evidence)
          return true;
        case 'task.edit':
        case 'dependency.edit':
          // An agent may shape only the drafts it proposed itself.
          return (
            ctx.task !== undefined &&
            ctx.task.status === 'draft' &&
            ctx.task.createdBy === actorRef(actor)
          );
        case 'task.touch':
        case 'task.release':
        case 'task.handoff':
        case 'task.block':
        case 'task.submit':
          return ctx.ownsClaim === true;
        default:
          return false;
      }
  }
}

export function assertCan(actor: Actor, action: Action, ctx: PermissionContext = {}): void {
  if (!can(actor, action, ctx)) {
    throw new OpenTaskError('E_FORBIDDEN', `${actorRef(actor)} may not perform ${action}`, {
      action,
      actor: actorRef(actor),
    });
  }
}
