import type { Contract } from './contract.js';

export const TASK_STATUSES = [
  'draft',
  'todo',
  'in_progress',
  'blocked',
  'review',
  'done',
  'cancelled',
] as const;
export type TaskStatus = (typeof TASK_STATUSES)[number];

export type ReleaseReason =
  | 'released'
  | 'handoff'
  | 'expired'
  | 'submitted'
  | 'blocked'
  | 'reassigned'
  | 'cancelled';

export interface ClaimView {
  id: number;
  agentId: string;
  epoch: number;
  acquiredAt: number;
  leaseExpiresAt: number;
  leaseSec: number;
  lastTouchAt: number;
  worktree: string | null;
  scope: string[];
}

export interface TaskView {
  id: number;
  parentId: number | null;
  title: string;
  description: string;
  /** Status as stored. */
  status: TaskStatus;
  /** Status after rolling up children. Equals `status` for leaf tasks. */
  effectiveStatus: TaskStatus;
  priority: number;
  assigneeHint: string | null;
  contract: Contract;
  contractVersion: number;
  verifyCmd: string | null;
  blockedReason: string | null;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
  dependsOn: number[];
  /** Dependencies that are not done yet. */
  waitingOn: number[];
  /** Has at least one non-cancelled child. Containers cannot be claimed. */
  isContainer: boolean;
  /** Todo, leaf, every dependency done, nobody holds it. */
  ready: boolean;
  claim: ClaimView | null;
  /** A claim exists and its lease has run out but nobody has reaped it yet. */
  stale: boolean;
  /** Direct children, only for containers. */
  progress: { done: number; total: number } | null;
}

export interface PreviousClaim {
  agentId: string;
  epoch: number;
  releasedAt: number;
  reason: ReleaseReason | null;
  worktree: string | null;
}

export interface ClaimResult {
  claim: ClaimView;
  task: TaskView;
  previous: PreviousClaim | null;
  warnings: string[];
}

export interface TouchResult {
  leaseExpiresAt: number;
  contractChanged: boolean;
  contractVersion: number;
}

export interface ReapedClaim {
  taskId: number;
  agentId: string;
  epoch: number;
}

export interface EventView {
  id: number;
  ts: number;
  taskId: number | null;
  actor: string;
  type: string;
  payload: Record<string, unknown>;
}

export interface Summary {
  /** Work items (tasks without subtasks). */
  total: number;
  /** Tasks that group others. Not counted in `total` or `byStatus`. */
  containers: number;
  byStatus: Record<string, number>;
  ready: number;
  stale: number;
  activeAgents: number;
}

export interface AgentView {
  id: string;
  provider: string;
  worktree: string | null;
  lastSeen: number;
  activeTasks: number[];
}
