import { OpenTaskError } from '../shared/errors.js';
import type { TaskStatus } from './types.js';

/** Every legal status change. Who may trigger each one is decided in permissions.ts. */
export const TRANSITIONS: ReadonlyArray<readonly [TaskStatus, TaskStatus]> = [
  ['draft', 'todo'], // human approves a proposal
  ['draft', 'cancelled'],
  ['todo', 'in_progress'], // claim
  ['todo', 'blocked'], // human parks it
  ['todo', 'cancelled'],
  ['in_progress', 'todo'], // release, forced release, lease expiry
  ['in_progress', 'blocked'], // blocker reported
  ['in_progress', 'review'], // submit
  ['in_progress', 'cancelled'],
  ['blocked', 'todo'], // unblock
  ['blocked', 'cancelled'],
  ['review', 'done'], // human approves
  ['review', 'todo'], // human rejects
  ['review', 'cancelled'],
  ['done', 'todo'], // human reopens
  ['cancelled', 'todo'], // human reopens
];

export function canTransition(from: TaskStatus, to: TaskStatus): boolean {
  return TRANSITIONS.some(([f, t]) => f === from && t === to);
}

export function assertTransition(from: TaskStatus, to: TaskStatus): void {
  if (!canTransition(from, to)) {
    throw new OpenTaskError('E_INVALID_TRANSITION', `a ${from} task cannot become ${to}`, {
      from,
      to,
    });
  }
}
