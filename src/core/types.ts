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

/**
 * Who decides a task in review.
 * - human: a person approves or sends back (the default).
 * - peer: another agent decides; a person may always step in.
 * - self: the agent writes a self-review before submitting, then a person decides.
 */
export const REVIEW_POLICIES = ['human', 'peer', 'self'] as const;
export type ReviewPolicy = (typeof REVIEW_POLICIES)[number];

export interface ReviewState {
  policy: ReviewPolicy;
  /** Peer rejections so far. */
  rounds: number;
  maxRounds: number;
  /** Peer review did not converge, so only a human may decide now. */
  escalated: boolean;
  /** Who may decide right now; null unless the task is in review. */
  awaiting: 'human' | 'peer' | null;
  /** The agent whose work is in review; null unless the task is in review. */
  author: string | null;
}

export interface ReviewView {
  id: number;
  taskId: number;
  /** Claim epoch of the work being reviewed. */
  epoch: number;
  /** Attempt number: 1 for the first submit. */
  round: number;
  kind: 'self' | 'peer' | 'human';
  /** "human" or "agent:<id>". */
  reviewer: string;
  verdict: 'pass' | 'approve' | 'reject';
  comment: string;
  evidence: Evidence['status'];
  createdAt: number;
}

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

/** Structured handoff written by the holder of a claim, so the next agent starts informed. */
export interface HandoffView {
  taskId: number;
  epoch: number;
  agentId: string;
  done: string;
  remaining: string;
  decisions: string[];
  watchOut: string;
  files: string[];
  verify: string | null;
  branch: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface HandoffInput {
  done?: string;
  remaining?: string;
  decisions?: string[];
  watchOut?: string;
  files?: string[];
  verify?: string | null;
  branch?: string | null;
}

/** One human-readable line of difference between the contract an agent worked under and the current one. */
export interface ContractChange {
  field: string;
  detail: string;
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
  review: ReviewState;
  contract: Contract;
  contractVersion: number;
  verifyCmd: string | null;
  /** Result of the last submit's verify run; null until a task has been submitted. */
  evidence: Evidence | null;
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
  /** Latest structured handoff, from any past claim. */
  handoff: HandoffView | null;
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
  /** Handoff left by the previous holder, if any. */
  handoff: HandoffView | null;
  /** Contract changes since the previous claim, when a snapshot exists. */
  contractDiff: ContractChange[];
  warnings: string[];
}

/** One command run while submitting a task. */
export interface VerifyRun {
  taskId: number;
  cmd: string;
  cwd: string;
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  /** Commit the verification ran against, when the worktree is a git repository. */
  sha: string | null;
  /** Last part of stdout+stderr, enough to see why it failed. */
  tail: string;
}

/**
 * What the verify runner produced at submit time. Stored per task and shown to the
 * reviewer; it supports the human decision and never replaces it (ADR 0006, 0012).
 */
export interface Evidence {
  status: 'passed' | 'failed' | 'skipped' | 'none';
  ranAt: number;
  runs: VerifyRun[];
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

/** One period during which an agent held a task. */
export interface ClaimHistory {
  taskId: number;
  agentId: string;
  epoch: number;
  acquiredAt: number;
  /** Null while the claim is still active. */
  releasedAt: number | null;
  reason: ReleaseReason | null;
  worktree: string | null;
  /** Seconds held; for an active claim, up to the time of the query. */
  heldSec: number;
}

/** The story of one task, oldest first. With `tree`, subtasks are included. */
export interface TaskHistory {
  task: TaskView;
  /** Task ids the history covers: the task, plus its descendants with `tree`. */
  covers: number[];
  claims: ClaimHistory[];
  reviews: ReviewView[];
  events: EventView[];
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
