import { existsSync } from 'node:fs';
import type { Db, Param } from '../db/sqlite.js';
import { inTransaction } from '../db/tx.js';
import { systemClock, type Clock } from '../shared/clock.js';
import { OpenTaskError } from '../shared/errors.js';
import { normalizePattern, scopesOverlap } from '../shared/glob.js';
import { actorRef, SYSTEM, type Actor } from './actor.js';
import { parseContract, type Contract } from './contract.js';
import { assertCan } from './permissions.js';
import { REVIEW_POLICIES } from './types.js';
import { assertTransition } from './transitions.js';
import { defaultVerifyRunner, type VerifyRunner } from './verify.js';
import type {
  AgentView,
  ClaimHistory,
  ClaimResult,
  ClaimView,
  ContractChange,
  Evidence,
  EventView,
  HandoffInput,
  HandoffView,
  PreviousClaim,
  ReapedClaim,
  ReleaseReason,
  ReviewPolicy,
  ReviewState,
  ReviewView,
  Summary,
  TaskHistory,
  TaskStatus,
  TaskView,
  TouchResult,
  VerifyRun,
} from './types.js';

interface HandoffRow {
  claim_id: number;
  task_id: number;
  epoch: number;
  done: string;
  remaining: string;
  decisions: string;
  watch_out: string;
  files: string;
  verify: string | null;
  branch: string | null;
  created_by: string;
  created_at: number;
  updated_at: number;
}

interface TaskRow {
  id: number;
  parent_id: number | null;
  title: string;
  description: string;
  status: TaskStatus;
  priority: number;
  assignee_hint: string | null;
  review_policy: ReviewPolicy;
  review_rounds: number;
  review_escalated: number;
  contract: string;
  verify_cmd: string | null;
  evidence: string | null;
  blocked_reason: string | null;
  contract_version: number;
  created_by: string;
  created_at: number;
  updated_at: number;
}

interface ClaimRow {
  id: number;
  task_id: number;
  agent_id: string;
  epoch: number;
  acquired_at: number;
  lease_sec: number;
  lease_expires_at: number;
  last_touch_at: number;
  seen_contract_version: number;
  worktree: string | null;
  released_at: number | null;
  release_reason: ReleaseReason | null;
  contract_snapshot: string | null;
}

export interface EngineOptions {
  clock?: Clock;
  /** Peer rejections allowed before the task is handed to a human. Default 3. */
  maxPeerRounds?: number;
  /** Lease length in seconds when a claim does not ask for one. Default 30 minutes. */
  defaultLeaseSec?: number;
  /** Reject `submit` when a verify command fails. Default true; set false to record only. */
  verifyGate?: boolean;
  /** How long one verify command may run. Default 10 minutes. */
  verifyTimeoutMs?: number;
  /** Replace the subprocess runner; tests use this to stay deterministic. */
  verifyRunner?: VerifyRunner;
}

export interface CreateTaskInput {
  title: string;
  description?: string;
  parentId?: number;
  priority?: number;
  /** Humans only: create as a draft instead of todo. Agents always create drafts. */
  draft?: boolean;
  contract?: unknown;
  /** Shortcut for contract.scope.files. */
  files?: string[];
  verifyCmd?: string;
  dependsOn?: number[];
  assigneeHint?: string;
  /** Humans only. Defaults to the parent's policy, or human. */
  reviewPolicy?: ReviewPolicy;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  priority?: number;
  parentId?: number | null;
  contract?: unknown;
  files?: string[];
  verifyCmd?: string | null;
  assigneeHint?: string | null;
  /** Humans only. Changing it starts the peer rounds over. */
  reviewPolicy?: ReviewPolicy;
}

export interface ClaimOptions {
  /** Files this claim will edit. Defaults to the contract's scope. */
  files?: string[];
  leaseSec?: number;
  worktree?: string;
}

export interface EventQuery {
  taskId?: number;
  taskIds?: number[];
  afterId?: number;
  /** An agent id such as "opencode#1", or "human" or "system". */
  actor?: string;
  /** Prefix of the event type, such as "task." or "claim.expired". */
  type?: string;
  /** Epoch seconds, inclusive. */
  since?: number;
  until?: number;
  limit?: number;
  oldestFirst?: boolean;
}

export interface TaskFilter {
  status?: TaskStatus[];
  parentId?: number | null;
}

export interface SubmitOptions {
  summary?: string;
  /** Required when the task's review policy is `self`: what you checked against the acceptance criteria. */
  selfReview?: string;
  /** false skips the verify command and records `skipped` instead of running it. */
  verify?: boolean;
  /** Also run the verify command of every direct dependency that is done. */
  withDeps?: boolean;
}

const MAX_LEASE_SEC = 24 * 60 * 60;

function matchesHint(hint: string, actor: Actor): boolean {
  const h = hint.toLowerCase();
  return h === actor.id.toLowerCase() || (actor.provider !== undefined && h === actor.provider.toLowerCase());
}

const clip = (s: string): string => (s.length > 80 ? `${s.slice(0, 77)}...` : s);

/** Readable differences between the contract a previous holder saw and the current one. */
function diffContract(snapshot: string | null, after: Contract): ContractChange[] {
  if (!snapshot) return [];
  let before: Contract;
  try {
    before = parseContract(JSON.parse(snapshot));
  } catch {
    return [];
  }
  const out: ContractChange[] = [];
  if ((before.objective ?? '') !== (after.objective ?? '')) {
    out.push({ field: 'objective', detail: `${clip(before.objective ?? '(none)')} -> ${clip(after.objective ?? '(none)')}` });
  }
  if ((before.notes ?? '') !== (after.notes ?? '')) {
    out.push({ field: 'notes', detail: `${clip(before.notes ?? '(none)')} -> ${clip(after.notes ?? '(none)')}` });
  }
  const lists: Array<[string, string[], string[]]> = [
    ['files', before.scope.files, after.scope.files],
    ['inputs', before.inputs, after.inputs],
    ['outputs', before.outputs, after.outputs],
    ['constraints', before.constraints, after.constraints],
    ['interfaces', before.interfaces, after.interfaces],
    ['acceptance', before.acceptance, after.acceptance],
  ];
  for (const [field, oldList, newList] of lists) {
    for (const item of oldList) if (!newList.includes(item)) out.push({ field, detail: `- ${clip(item)}` });
    for (const item of newList) if (!oldList.includes(item)) out.push({ field, detail: `+ ${clip(item)}` });
  }
  return out;
}

/** Trim, drop empties and dedupe while keeping the writer's order. */
function cleanList(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of items) {
    const item = raw.trim();
    if (!item || seen.has(item)) continue;
    seen.add(item);
    out.push(item);
  }
  return out;
}

function parseList(json: string | undefined): string[] {
  if (!json) return [];
  try {
    const parsed: unknown = JSON.parse(json);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

/**
 * The core engine. It knows nothing about the CLI, the MCP server or the TUI.
 * Every public method takes the acting `Actor` first and checks what that actor may do.
 */
export class Engine {
  readonly clock: Clock;
  readonly defaultLeaseSec: number;
  private readonly verifyGate: boolean;
  private readonly verifyTimeoutMs: number;
  private readonly verifyRunner: VerifyRunner;
  readonly maxPeerRounds: number;

  constructor(
    readonly db: Db,
    opts: EngineOptions = {},
  ) {
    this.clock = opts.clock ?? systemClock;
    this.defaultLeaseSec = opts.defaultLeaseSec ?? 30 * 60;
    this.verifyGate = opts.verifyGate ?? true;
    this.verifyTimeoutMs = opts.verifyTimeoutMs ?? 10 * 60_000;
    this.verifyRunner = opts.verifyRunner ?? defaultVerifyRunner;
    this.maxPeerRounds = opts.maxPeerRounds ?? 3;
  }

  // ---------------------------------------------------------------- plumbing

  private tx<T>(fn: () => T): T {
    return inTransaction(this.db, fn);
  }

  private all<T>(sql: string, ...p: Param[]): T[] {
    return this.db.prepare(sql).all(...p) as unknown as T[];
  }

  private one<T>(sql: string, ...p: Param[]): T | undefined {
    return this.db.prepare(sql).get(...p) as unknown as T | undefined;
  }

  private run(sql: string, ...p: Param[]): { id: number; changes: number } {
    const r = this.db.prepare(sql).run(...p);
    return { id: Number(r.lastInsertRowid), changes: Number(r.changes) };
  }

  private event(actor: Actor, type: string, taskId: number | null, payload: object = {}): void {
    this.run(
      'INSERT INTO event (ts, task_id, actor, type, payload) VALUES (?, ?, ?, ?, ?)',
      this.clock.now(),
      taskId,
      actorRef(actor),
      type,
      JSON.stringify(payload),
    );
  }

  private row(id: number): TaskRow {
    const r = this.one<TaskRow>('SELECT * FROM task WHERE id = ?', id);
    if (!r) throw new OpenTaskError('E_NOT_FOUND', `task ${id} does not exist`, { id });
    return r;
  }

  /**
   * Children that count towards their parent. Drafts do not count while the parent is
   * itself approved, so an agent proposing a subtask cannot change what a human task is
   * (leaf or container, ready or not) before a human approves it.
   */
  private children(parent: TaskRow): TaskRow[] {
    const draftClause = parent.status === 'draft' ? '' : " AND status <> 'draft'";
    return this.all<TaskRow>(
      `SELECT * FROM task WHERE parent_id = ? AND status <> 'cancelled'${draftClause} ORDER BY id`,
      parent.id,
    );
  }

  private depsOf(id: number): number[] {
    return this.all<{ depends_on_id: number }>(
      'SELECT depends_on_id FROM dependency WHERE task_id = ? ORDER BY depends_on_id',
      id,
    ).map((r) => r.depends_on_id);
  }

  private descendantIds(id: number): number[] {
    return this.all<{ id: number }>(
      `WITH RECURSIVE d(id) AS (
         SELECT id FROM task WHERE parent_id = ?
         UNION ALL
         SELECT t.id FROM task t JOIN d ON t.parent_id = d.id
       ) SELECT id FROM d`,
      id,
    ).map((r) => r.id);
  }

  private activeClaim(taskId: number): ClaimRow | undefined {
    return this.one<ClaimRow>('SELECT * FROM claim WHERE task_id = ? AND released_at IS NULL', taskId);
  }

  private scopeOf(claimId: number): string[] {
    return this.all<{ pattern: string }>(
      'SELECT pattern FROM claim_scope WHERE claim_id = ? ORDER BY pattern',
      claimId,
    ).map((r) => r.pattern);
  }

  private claimView(c: ClaimRow): ClaimView {
    return {
      id: c.id,
      agentId: c.agent_id,
      epoch: c.epoch,
      acquiredAt: c.acquired_at,
      leaseExpiresAt: c.lease_expires_at,
      leaseSec: c.lease_sec,
      lastTouchAt: c.last_touch_at,
      worktree: c.worktree,
      scope: this.scopeOf(c.id),
    };
  }

  private handoffView(h: HandoffRow): HandoffView {
    return {
      taskId: h.task_id,
      epoch: h.epoch,
      agentId: h.created_by,
      done: h.done,
      remaining: h.remaining,
      decisions: parseList(h.decisions),
      watchOut: h.watch_out,
      files: parseList(h.files),
      verify: h.verify,
      branch: h.branch,
      createdAt: h.created_at,
      updatedAt: h.updated_at,
    };
  }

  /** The most recent handoff for a task, from any claim. */
  private handoffOf(taskId: number): HandoffView | null {
    const row = this.one<HandoffRow>('SELECT * FROM handoff WHERE task_id = ? ORDER BY updated_at DESC, claim_id DESC LIMIT 1', taskId);
    return row ? this.handoffView(row) : null;
  }

  private evidenceOf(json: string | null): Evidence | null {
    if (!json) return null;
    try {
      const parsed: unknown = JSON.parse(json);
      if (parsed && typeof parsed === 'object' && 'status' in parsed && 'runs' in parsed) {
        return parsed as Evidence;
      }
    } catch {
      /* an older or hand-edited row must not break every read */
    }
    return null;
  }

  /** A leaf is done when it is marked done. A container is done when all its children are. */
  private effectiveDone(id: number): boolean {
    const r = this.row(id);
    const kids = this.children(r);
    if (kids.length === 0) return r.status === 'done';
    return kids.every((k) => this.effectiveDone(k.id));
  }

  private effectiveStatus(r: TaskRow, kids: TaskRow[]): TaskStatus {
    if (kids.length === 0) return r.status;
    if (kids.every((k) => this.effectiveDone(k.id))) return 'done';
    if (kids.some((k) => k.status === 'in_progress' || k.status === 'review')) return 'in_progress';
    if (kids.every((k) => k.status === 'draft')) return 'draft';
    return r.status;
  }

  private reviewState(r: TaskRow): ReviewState {
    const escalated = r.review_escalated === 1;
    return {
      policy: r.review_policy,
      rounds: r.review_rounds,
      maxRounds: this.maxPeerRounds,
      escalated,
      awaiting: r.status !== 'review' ? null : r.review_policy === 'peer' && !escalated ? 'peer' : 'human',
      author: r.status === 'review' ? (this.submittedClaim(r.id)?.agent_id ?? null) : null,
    };
  }

  /** The claim whose work is in review now: the most recent one that ended in a submit. */
  private submittedClaim(taskId: number): ClaimRow | undefined {
    return this.one<ClaimRow>(
      "SELECT * FROM claim WHERE task_id = ? AND release_reason = 'submitted' ORDER BY epoch DESC LIMIT 1",
      taskId,
    );
  }

  private addReview(row: TaskRow, kind: ReviewView['kind'], reviewer: string, verdict: ReviewView['verdict'], comment: string): void {
    this.run(
      `INSERT INTO review (task_id, epoch, round, kind, reviewer, verdict, comment, evidence, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      row.id,
      this.submittedClaim(row.id)?.epoch ?? 0,
      row.review_rounds + 1,
      kind,
      reviewer,
      verdict,
      comment,
      this.evidenceOf(row.evidence)?.status ?? 'none',
      this.clock.now(),
    );
  }

  private view(r: TaskRow): TaskView {
    const kids = this.children(r);
    const dependsOn = this.depsOf(r.id);
    const waitingOn = dependsOn.filter((d) => !this.effectiveDone(d));
    const claimRow = this.activeClaim(r.id);
    const isContainer = kids.length > 0;
    return {
      id: r.id,
      parentId: r.parent_id,
      title: r.title,
      description: r.description,
      status: r.status,
      effectiveStatus: this.effectiveStatus(r, kids),
      priority: r.priority,
      assigneeHint: r.assignee_hint,
      review: this.reviewState(r),
      contract: parseContract(JSON.parse(r.contract)),
      contractVersion: r.contract_version,
      verifyCmd: r.verify_cmd,
      evidence: this.evidenceOf(r.evidence),
      blockedReason: r.blocked_reason,
      createdBy: r.created_by,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      dependsOn,
      waitingOn,
      isContainer,
      ready: r.status === 'todo' && !isContainer && waitingOn.length === 0 && !claimRow,
      claim: claimRow ? this.claimView(claimRow) : null,
      handoff: this.handoffOf(r.id),
      stale: claimRow ? claimRow.lease_expires_at <= this.clock.now() : false,
      progress: isContainer
        ? { done: kids.filter((k) => this.effectiveDone(k.id)).length, total: kids.length }
        : null,
    };
  }

  private setStatus(row: TaskRow, to: TaskStatus, blockedReason: string | null = null): void {
    assertTransition(row.status, to);
    this.run(
      'UPDATE task SET status = ?, blocked_reason = ?, updated_at = ? WHERE id = ?',
      to,
      blockedReason,
      this.clock.now(),
      row.id,
    );
  }

  private endClaim(c: ClaimRow, reason: ReleaseReason): void {
    // Snapshot what the holder was working against; the next claim diffs it against
    // the current contract. A released claim is the only record of an older plan.
    const task = this.row(c.task_id);
    this.run(
      'UPDATE claim SET released_at = ?, release_reason = ?, contract_snapshot = ? WHERE id = ?',
      this.clock.now(),
      reason,
      task.contract,
      c.id,
    );
  }

  private upsertAgent(actor: Actor, worktree?: string): void {
    const now = this.clock.now();
    this.run(
      `INSERT INTO agent (id, provider, worktree, first_seen, last_seen) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET last_seen = excluded.last_seen,
         worktree = COALESCE(excluded.worktree, agent.worktree)`,
      actor.id,
      actor.provider ?? actor.kind,
      worktree ?? null,
      now,
      now,
    );
  }

  /** The active claim, provided `actor` holds it. Throws E_NOT_OWNER otherwise. */
  private ownedClaim(actor: Actor, taskId: number): ClaimRow {
    const claim = this.activeClaim(taskId);
    if (!claim) {
      this.row(taskId);
      const last = this.one<ClaimRow>(
        'SELECT * FROM claim WHERE task_id = ? ORDER BY id DESC LIMIT 1',
        taskId,
      );
      const expiredForYou = last?.release_reason === 'expired' && last.agent_id === actor.id;
      throw new OpenTaskError(
        'E_NOT_OWNER',
        expiredForYou
          ? `your lease on task ${taskId} expired and the task went back to the queue; claim it again if it is still free`
          : `you do not hold a claim on task ${taskId}`,
        { taskId },
      );
    }
    if (claim.agent_id !== actor.id) {
      throw new OpenTaskError('E_NOT_OWNER', `task ${taskId} is held by ${claim.agent_id}`, {
        taskId,
        heldBy: claim.agent_id,
      });
    }
    return claim;
  }

  private renew(claim: ClaimRow, task: TaskRow, actor: Actor): TouchResult {
    const now = this.clock.now();
    const leaseExpiresAt = now + claim.lease_sec;
    this.run(
      'UPDATE claim SET lease_expires_at = ?, last_touch_at = ?, seen_contract_version = ? WHERE id = ?',
      leaseExpiresAt,
      now,
      task.contract_version,
      claim.id,
    );
    this.run('UPDATE agent SET last_seen = ? WHERE id = ?', now, actor.id);
    return {
      leaseExpiresAt,
      contractChanged: task.contract_version !== claim.seen_contract_version,
      contractVersion: task.contract_version,
    };
  }

  // ------------------------------------------------------------------- tasks

  createTask(actor: Actor, input: CreateTaskInput): TaskView {
    assertCan(actor, 'task.create');
    const title = input.title?.trim();
    if (!title) throw new OpenTaskError('E_INVALID_INPUT', 'a task needs a title');
    const priority = input.priority ?? 2;
    if (!Number.isInteger(priority) || priority < 0 || priority > 3) {
      throw new OpenTaskError('E_INVALID_INPUT', 'priority must be an integer from 0 (urgent) to 3 (low)');
    }
    const contract = parseContract(input.contract ?? {});
    contract.scope.files = (input.files?.length ? input.files : contract.scope.files).map(normalizePattern);
    if (input.reviewPolicy !== undefined) {
      assertCan(actor, 'task.policy');
      this.checkPolicy(input.reviewPolicy);
    }

    return this.tx(() => {
      let policy: ReviewPolicy = input.reviewPolicy ?? 'human';
      if (input.parentId !== undefined) {
        const parent = this.row(input.parentId);
        if (input.reviewPolicy === undefined) policy = parent.review_policy;
        if (parent.status === 'done' || parent.status === 'cancelled') {
          throw new OpenTaskError('E_INVALID_INPUT', `parent task ${parent.id} is ${parent.status}`);
        }
        if (this.activeClaim(parent.id)) {
          throw new OpenTaskError('E_INVALID_INPUT', `parent task ${parent.id} is being worked on and cannot get children`);
        }
      }
      const status: TaskStatus = actor.kind === 'agent' || input.draft ? 'draft' : 'todo';
      const now = this.clock.now();
      const { id } = this.run(
        `INSERT INTO task (parent_id, title, description, status, priority, assignee_hint, review_policy, contract,
                           verify_cmd, created_by, created_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        input.parentId ?? null,
        title,
        input.description ?? '',
        status,
        priority,
        input.assigneeHint ?? null,
        policy,
        JSON.stringify(contract),
        input.verifyCmd ?? null,
        actorRef(actor),
        now,
        now,
      );
      for (const dep of input.dependsOn ?? []) this.insertDependency(actor, id, dep);
      this.event(actor, 'task.created', id, { title, status, parentId: input.parentId ?? null, ...(policy !== 'human' ? { reviewPolicy: policy } : {}) });
      return this.view(this.row(id));
    });
  }

  updateTask(actor: Actor, id: number, patch: UpdateTaskInput): TaskView {
    return this.tx(() => {
      const row = this.row(id);
      assertCan(actor, 'task.edit', { task: { createdBy: row.created_by, status: row.status } });
      if (row.status === 'done' || row.status === 'cancelled') {
        throw new OpenTaskError('E_INVALID_INPUT', `task ${id} is ${row.status}; reopen it before editing`);
      }
      const sets: string[] = [];
      const vals: Param[] = [];
      const changed: string[] = [];
      let bump = false;

      if (patch.title !== undefined) {
        if (!patch.title.trim()) throw new OpenTaskError('E_INVALID_INPUT', 'a task needs a title');
        sets.push('title = ?');
        vals.push(patch.title.trim());
        changed.push('title');
      }
      if (patch.description !== undefined) {
        sets.push('description = ?');
        vals.push(patch.description);
        changed.push('description');
      }
      if (patch.priority !== undefined) {
        if (!Number.isInteger(patch.priority) || patch.priority < 0 || patch.priority > 3) {
          throw new OpenTaskError('E_INVALID_INPUT', 'priority must be an integer from 0 (urgent) to 3 (low)');
        }
        sets.push('priority = ?');
        vals.push(patch.priority);
        changed.push('priority');
      }
      if (patch.parentId !== undefined) {
        if (patch.parentId === id) throw new OpenTaskError('E_INVALID_INPUT', 'a task cannot be its own parent');
        if (patch.parentId !== null) {
          this.row(patch.parentId); // E_NOT_FOUND if it does not exist
          let cursor: number | null = patch.parentId;
          while (cursor !== null) {
            if (cursor === id) throw new OpenTaskError('E_CYCLE', `moving ${id} under ${patch.parentId} would create a cycle`);
            cursor = this.row(cursor).parent_id;
          }
        }
        sets.push('parent_id = ?');
        vals.push(patch.parentId);
        changed.push('parent');
      }
      if (patch.contract !== undefined || patch.files !== undefined) {
        const base = patch.contract !== undefined ? parseContract(patch.contract) : parseContract(JSON.parse(row.contract));
        if (patch.files !== undefined) base.scope.files = patch.files;
        base.scope.files = base.scope.files.map(normalizePattern);
        sets.push('contract = ?');
        vals.push(JSON.stringify(base));
        changed.push('contract');
        bump = true;
      }
      if (patch.verifyCmd !== undefined) {
        sets.push('verify_cmd = ?');
        vals.push(patch.verifyCmd);
        changed.push('verifyCmd');
        bump = true;
      }
      if (patch.assigneeHint !== undefined) {
        sets.push('assignee_hint = ?');
        vals.push(patch.assigneeHint);
        changed.push('assigneeHint');
      }
      if (patch.reviewPolicy !== undefined) {
        assertCan(actor, 'task.policy');
        this.checkPolicy(patch.reviewPolicy);
        if (patch.reviewPolicy !== row.review_policy) {
          sets.push('review_policy = ?', 'review_rounds = 0', 'review_escalated = 0');
          vals.push(patch.reviewPolicy);
          changed.push('reviewPolicy');
        }
      }
      if (sets.length === 0) return this.view(row);
      if (bump) sets.push('contract_version = contract_version + 1');
      sets.push('updated_at = ?');
      vals.push(this.clock.now(), id);
      this.run(`UPDATE task SET ${sets.join(', ')} WHERE id = ?`, ...vals);
      this.event(actor, 'task.updated', id, { changed });
      return this.view(this.row(id));
    });
  }

  /** Human approves a draft. With `recursive`, the drafts below it too. */
  approveTask(actor: Actor, id: number, opts: { recursive?: boolean } = {}): number[] {
    assertCan(actor, 'task.approve');
    return this.tx(() => {
      const ids = [id, ...(opts.recursive ? this.descendantIds(id) : [])];
      const approved: number[] = [];
      for (const tid of ids) {
        const row = this.row(tid);
        if (tid !== id && row.status !== 'draft') continue;
        this.setStatus(row, 'todo');
        this.event(actor, 'task.approved', tid, {});
        approved.push(tid);
      }
      return approved;
    });
  }

  cancelTask(actor: Actor, id: number): number[] {
    assertCan(actor, 'task.cancel');
    return this.tx(() => {
      const root = this.row(id);
      const rows = [root, ...this.descendantIds(id).map((d) => this.row(d))];
      const cancelled: number[] = [];
      for (const row of rows) {
        if (row.id !== id && (row.status === 'done' || row.status === 'cancelled')) continue;
        const claim = this.activeClaim(row.id);
        if (claim) this.endClaim(claim, 'cancelled');
        this.setStatus(row, 'cancelled');
        this.event(actor, 'task.cancelled', row.id, {});
        cancelled.push(row.id);
      }
      return cancelled;
    });
  }

  reopenTask(actor: Actor, id: number): TaskView {
    assertCan(actor, 'task.reopen');
    return this.tx(() => {
      const row = this.row(id);
      this.setStatus(row, 'todo');
      this.run('UPDATE task SET review_rounds = 0, review_escalated = 0 WHERE id = ?', id);
      this.event(actor, 'task.reopened', id, { from: row.status });
      return this.view(this.row(id));
    });
  }

  // ------------------------------------------------------------- dependencies

  private insertDependency(actor: Actor, taskId: number, dependsOnId: number): void {
    const task = this.row(taskId);
    this.row(dependsOnId);
    assertCan(actor, 'dependency.edit', { task: { createdBy: task.created_by, status: task.status } });
    if (!['draft', 'todo', 'blocked'].includes(task.status)) {
      throw new OpenTaskError('E_INVALID_INPUT', `cannot add a dependency to a ${task.status} task`);
    }
    if (taskId === dependsOnId) throw new OpenTaskError('E_CYCLE', 'a task cannot depend on itself');
    // Cycle if taskId is already somewhere upstream of dependsOnId.
    const cycle = this.one<{ x: number }>(
      `WITH RECURSIVE up(id) AS (
         SELECT depends_on_id FROM dependency WHERE task_id = ?
         UNION
         SELECT d.depends_on_id FROM dependency d JOIN up ON d.task_id = up.id
       ) SELECT 1 AS x FROM up WHERE id = ? LIMIT 1`,
      dependsOnId,
      taskId,
    );
    if (cycle) {
      throw new OpenTaskError('E_CYCLE', `task ${dependsOnId} already depends on task ${taskId}, directly or indirectly`, {
        taskId,
        dependsOnId,
      });
    }
    const r = this.run('INSERT OR IGNORE INTO dependency (task_id, depends_on_id) VALUES (?, ?)', taskId, dependsOnId);
    if (r.changes > 0) this.event(actor, 'dependency.added', taskId, { dependsOn: dependsOnId });
  }

  addDependency(actor: Actor, taskId: number, dependsOnId: number): TaskView {
    return this.tx(() => {
      this.insertDependency(actor, taskId, dependsOnId);
      return this.view(this.row(taskId));
    });
  }

  removeDependency(actor: Actor, taskId: number, dependsOnId: number): TaskView {
    return this.tx(() => {
      const task = this.row(taskId);
      assertCan(actor, 'dependency.edit', { task: { createdBy: task.created_by, status: task.status } });
      const r = this.run('DELETE FROM dependency WHERE task_id = ? AND depends_on_id = ?', taskId, dependsOnId);
      if (r.changes > 0) this.event(actor, 'dependency.removed', taskId, { dependsOn: dependsOnId });
      return this.view(this.row(taskId));
    });
  }

  // -------------------------------------------------------------------- reads

  getTask(id: number): TaskView {
    return this.view(this.row(id));
  }

  listTasks(filter: TaskFilter = {}): TaskView[] {
    const where: string[] = [];
    const p: Param[] = [];
    if (filter.status?.length) {
      where.push(`status IN (${filter.status.map(() => '?').join(',')})`);
      p.push(...filter.status);
    }
    if (filter.parentId === null) where.push('parent_id IS NULL');
    else if (filter.parentId !== undefined) {
      where.push('parent_id = ?');
      p.push(filter.parentId);
    }
    const sql = `SELECT * FROM task ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY priority, id`;
    return this.all<TaskRow>(sql, ...p).map((r) => this.view(r));
  }

  /** Tasks an agent may claim right now. Recovers expired leases first, so the answer is current. */
  readyTasks(): TaskView[] {
    this.reapExpired();
    return this.listTasks({ status: ['todo'] }).filter((t) => t.ready);
  }

  /**
   * Activity, newest first unless `oldestFirst`. Filters combine with AND.
   * `actor` is an agent id ("opencode#1"), "human" or "system"; an agent also matches
   * system events that name it, such as an expired lease. `type` matches a prefix
   * ("task.", "claim.expired"). `since` and `until` are epoch seconds.
   */
  events(opts: EventQuery = {}): EventView[] {
    const where: string[] = [];
    const p: Param[] = [];
    if (opts.taskId !== undefined) {
      where.push('task_id = ?');
      p.push(opts.taskId);
    }
    if (opts.taskIds !== undefined) {
      if (opts.taskIds.length === 0) return [];
      where.push(`task_id IN (${opts.taskIds.map(() => '?').join(',')})`);
      p.push(...opts.taskIds);
    }
    if (opts.afterId !== undefined) {
      where.push('id > ?');
      p.push(opts.afterId);
    }
    if (opts.actor !== undefined) {
      const ref = opts.actor === 'human' || opts.actor === 'system' ? opts.actor : `agent:${opts.actor}`;
      where.push("(actor = ? OR json_extract(payload, '$.agent') = ?)");
      p.push(ref, opts.actor);
    }
    if (opts.type !== undefined) {
      where.push("substr(type, 1, ?) = ?");
      p.push([...opts.type].length, opts.type);
    }
    if (opts.since !== undefined) {
      where.push('ts >= ?');
      p.push(opts.since);
    }
    if (opts.until !== undefined) {
      where.push('ts <= ?');
      p.push(opts.until);
    }
    p.push(opts.limit ?? 50);
    const rows = this.all<{ id: number; ts: number; task_id: number | null; actor: string; type: string; payload: string }>(
      `SELECT * FROM event ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY id ${opts.oldestFirst ? 'ASC' : 'DESC'} LIMIT ?`,
      ...p,
    );
    return rows.map((r) => ({
      id: r.id,
      ts: r.ts,
      taskId: r.task_id,
      actor: r.actor,
      type: r.type,
      payload: JSON.parse(r.payload) as Record<string, unknown>,
    }));
  }

  /** Everything that happened to a task: who held it and for how long, and every event in order. */
  history(taskId: number, opts: { tree?: boolean } = {}): TaskHistory {
    const task = this.getTask(taskId);
    const covers = opts.tree ? [taskId, ...this.descendantIds(taskId)] : [taskId];
    const events = this.events({ taskIds: covers, oldestFirst: true, limit: 10_000 });
    const now = this.clock.now();
    const claims = this.all<ClaimRow>(
      `SELECT * FROM claim WHERE task_id IN (${covers.map(() => '?').join(',')}) ORDER BY acquired_at, id`,
      ...covers,
    ).map(
      (c): ClaimHistory => ({
        taskId: c.task_id,
        agentId: c.agent_id,
        epoch: c.epoch,
        acquiredAt: c.acquired_at,
        releasedAt: c.released_at,
        reason: c.release_reason,
        worktree: c.worktree,
        heldSec: Math.max(0, (c.released_at ?? now) - c.acquired_at),
      }),
    );
    const reviews = covers.flatMap((id) => this.reviews(id)).sort((x, y) => x.id - y.id);
    return { task, covers, claims, reviews, events };
  }

  agents(): AgentView[] {
    const rows = this.all<{ id: string; provider: string; worktree: string | null; last_seen: number }>(
      'SELECT id, provider, worktree, last_seen FROM agent ORDER BY last_seen DESC',
    );
    return rows.map((a) => ({
      id: a.id,
      provider: a.provider,
      worktree: a.worktree,
      lastSeen: a.last_seen,
      activeTasks: this.all<{ task_id: number }>(
        'SELECT task_id FROM claim WHERE agent_id = ? AND released_at IS NULL ORDER BY task_id',
        a.id,
      ).map((c) => c.task_id),
    }));
  }

  /** Tasks this agent holds right now, including ones whose lease ran out but nobody took over. */
  heldBy(agentId: string): TaskView[] {
    return this.all<{ task_id: number }>(
      'SELECT task_id FROM claim WHERE agent_id = ? AND released_at IS NULL ORDER BY task_id',
      agentId,
    ).map((r) => this.getTask(r.task_id));
  }

  /** Counts work items only: a container cannot be finished by itself, so it is not counted. */
  summary(): Summary {
    const views = this.listTasks();
    const leaves = views.filter((v) => !v.isContainer);
    const byStatus: Record<string, number> = {};
    for (const v of leaves) byStatus[v.effectiveStatus] = (byStatus[v.effectiveStatus] ?? 0) + 1;
    return {
      total: leaves.length,
      containers: views.length - leaves.length,
      byStatus,
      ready: views.filter((v) => v.ready).length,
      stale: views.filter((v) => v.stale).length,
      activeAgents: new Set(views.flatMap((v) => (v.claim ? [v.claim.agentId] : []))).size,
    };
  }

  /** Changes whenever another connection commits. Lets a UI poll cheaply. */
  dataVersion(): number {
    return (this.one<{ data_version: number }>('PRAGMA data_version') ?? { data_version: 0 }).data_version;
  }

  // ------------------------------------------------------------------- claims

  private scopeConflicts(taskId: number, mine: string[]) {
    if (mine.length === 0) return [];
    const held = this.all<{ task_id: number; agent_id: string; pattern: string }>(
      `SELECT c.task_id, c.agent_id, s.pattern
         FROM claim_scope s JOIN claim c ON c.id = s.claim_id
        WHERE c.released_at IS NULL AND c.task_id <> ?`,
      taskId,
    );
    const conflicts: Array<{ taskId: number; heldBy: string; theirs: string; mine: string }> = [];
    for (const h of held) {
      for (const m of mine) {
        if (scopesOverlap(h.pattern, m)) conflicts.push({ taskId: h.task_id, heldBy: h.agent_id, theirs: h.pattern, mine: m });
      }
    }
    return conflicts;
  }

  /**
   * Take a task. All checks and the write happen under one write lock, so when several
   * processes race for the same task exactly one wins and the rest get a clear error.
   */
  claimTask(actor: Actor, taskId: number, opts: ClaimOptions = {}): ClaimResult {
    assertCan(actor, 'task.claim');
    const leaseSec = opts.leaseSec ?? this.defaultLeaseSec;
    if (!Number.isInteger(leaseSec) || leaseSec < 1 || leaseSec > MAX_LEASE_SEC) {
      throw new OpenTaskError('E_INVALID_INPUT', `lease must be between 1 second and ${MAX_LEASE_SEC} seconds`);
    }

    return this.tx(() => {
      this.reapInTx();
      const row = this.row(taskId);

      const existing = this.activeClaim(taskId);
      if (existing) {
        throw new OpenTaskError('E_CLAIMED', `task ${taskId} is already claimed by ${existing.agent_id}`, {
          taskId,
          heldBy: existing.agent_id,
          leaseExpiresAt: existing.lease_expires_at,
        });
      }
      if (row.status !== 'todo') {
        throw new OpenTaskError('E_INVALID_TRANSITION', `task ${taskId} is ${row.status}; only todo tasks can be claimed`, {
          taskId,
          status: row.status,
        });
      }
      if (this.children(row).length > 0) {
        throw new OpenTaskError('E_CONTAINER', `task ${taskId} has subtasks; claim one of them instead`, { taskId });
      }
      const waitingOn = this.depsOf(taskId).filter((d) => !this.effectiveDone(d));
      if (waitingOn.length > 0) {
        throw new OpenTaskError('E_NOT_READY', `task ${taskId} is waiting on ${waitingOn.map((d) => `#${d}`).join(', ')}`, {
          taskId,
          waitingOn,
        });
      }
      if (actor.kind === 'agent' && row.assignee_hint && !matchesHint(row.assignee_hint, actor)) {
        throw new OpenTaskError('E_NOT_ASSIGNED', `task ${taskId} is reserved for ${row.assignee_hint}`, {
          taskId,
          assignee: row.assignee_hint,
        });
      }

      const contract: Contract = parseContract(JSON.parse(row.contract));
      const files = [...new Set((opts.files ?? contract.scope.files).map(normalizePattern))];
      const conflicts = this.scopeConflicts(taskId, files);
      if (conflicts.length > 0) {
        throw new OpenTaskError(
          'E_SCOPE_CONFLICT',
          `those files overlap with work in progress on task ${conflicts.map((c) => `#${c.taskId}`).join(', ')}`,
          { taskId, conflicts },
        );
      }

      const previousRow = this.one<ClaimRow>(
        'SELECT * FROM claim WHERE task_id = ? AND released_at IS NOT NULL ORDER BY id DESC LIMIT 1',
        taskId,
      );
      const epoch = (this.one<{ e: number }>('SELECT COALESCE(MAX(epoch), 0) + 1 AS e FROM claim WHERE task_id = ?', taskId)?.e) ?? 1;
      const now = this.clock.now();
      this.upsertAgent(actor, opts.worktree);
      const { id: claimId } = this.run(
        `INSERT INTO claim (task_id, agent_id, epoch, acquired_at, lease_sec, lease_expires_at,
                            last_touch_at, seen_contract_version, worktree)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        taskId,
        actor.id,
        epoch,
        now,
        leaseSec,
        now + leaseSec,
        now,
        row.contract_version,
        opts.worktree ?? null,
      );
      for (const f of files) this.run('INSERT INTO claim_scope (claim_id, pattern) VALUES (?, ?)', claimId, f);
      this.setStatus(row, 'in_progress');
      this.event(actor, 'claim.acquired', taskId, { claimId, epoch, files, leaseSec });

      const previous: PreviousClaim | null = previousRow
        ? {
            agentId: previousRow.agent_id,
            epoch: previousRow.epoch,
            releasedAt: previousRow.released_at ?? 0,
            reason: previousRow.release_reason,
            worktree: previousRow.worktree,
          }
        : null;

      const claim = this.activeClaim(taskId);
      if (!claim) throw new OpenTaskError('E_INTERNAL', 'claim vanished inside its own transaction');
      return {
        claim: this.claimView(claim),
        task: this.view(this.row(taskId)),
        previous,
        handoff: this.handoffOf(taskId),
        contractDiff: diffContract(previousRow?.contract_snapshot ?? null, contract),
        warnings: files.length === 0 ? ['no_file_scope'] : [],
      };
    });
  }

  /** Renew the lease. The holder calls this (directly or through `addNote`) while it works. */
  touch(actor: Actor, taskId: number): TouchResult {
    return this.tx(() => {
      const claim = this.ownedClaim(actor, taskId);
      assertCan(actor, 'task.touch', { ownsClaim: true });
      return this.renew(claim, this.row(taskId), actor);
    });
  }

  /** Progress note. Also renews the lease when the actor holds the claim. */
  addNote(actor: Actor, taskId: number, text: string): TouchResult | null {
    if (!text.trim()) throw new OpenTaskError('E_INVALID_INPUT', 'a note cannot be empty');
    return this.tx(() => {
      const row = this.row(taskId);
      const claim = this.activeClaim(taskId);
      const holds = claim?.agent_id === actor.id;
      if (actor.kind === 'agent' && !holds) {
        throw new OpenTaskError('E_NOT_OWNER', `you do not hold a claim on task ${taskId}`, { taskId });
      }
      this.event(actor, 'task.note', taskId, { text });
      return claim && holds ? this.renew(claim, row, actor) : null;
    });
  }

  /**
   * Record the structured handoff for the claim the actor holds. Writing it again
   * replaces fields that are present and keeps the rest, so an agent can refine it.
   */
  setHandoff(actor: Actor, taskId: number, input: HandoffInput): HandoffView {
    return this.tx(() => {
      const claim = this.activeClaim(taskId);
      if (!claim) {
        throw new OpenTaskError('E_INVALID_TRANSITION', `task ${taskId} has no active claim, so there is nobody to hand off to`, {
          taskId,
        });
      }
      assertCan(actor, 'task.handoff', { ownsClaim: claim.agent_id === actor.id });
      if (Object.values(input).every((v) => v === undefined)) {
        throw new OpenTaskError('E_INVALID_INPUT', 'a handoff needs at least one field');
      }

      const existing = this.one<HandoffRow>('SELECT * FROM handoff WHERE claim_id = ?', claim.id);
      const now = this.clock.now();
      const done = input.done === undefined ? (existing?.done ?? '') : input.done.trim();
      const remaining = input.remaining === undefined ? (existing?.remaining ?? '') : input.remaining.trim();
      const decisions = input.decisions === undefined ? (existing?.decisions ?? '[]') : JSON.stringify(cleanList(input.decisions));
      const watchOut = input.watchOut === undefined ? (existing?.watch_out ?? '') : input.watchOut.trim();
      const files = input.files === undefined ? (existing?.files ?? '[]') : JSON.stringify(cleanList(input.files));
      const verify = input.verify === undefined ? (existing?.verify ?? null) : input.verify;
      const branch = input.branch === undefined ? (existing?.branch ?? null) : input.branch;

      if (existing) {
        this.run(
          `UPDATE handoff SET done = ?, remaining = ?, decisions = ?, watch_out = ?, files = ?,
                              verify = ?, branch = ?, updated_at = ?
           WHERE claim_id = ?`,
          done,
          remaining,
          decisions,
          watchOut,
          files,
          verify,
          branch,
          now,
          claim.id,
        );
      } else {
        this.run(
          `INSERT INTO handoff (claim_id, task_id, epoch, done, remaining, decisions, watch_out, files,
                                verify, branch, created_by, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          claim.id,
          taskId,
          claim.epoch,
          done,
          remaining,
          decisions,
          watchOut,
          files,
          verify,
          branch,
          actor.id,
          now,
          now,
        );
      }

      const changed = Object.entries(input)
        .filter(([, v]) => v !== undefined)
        .map(([k]) => k);
      this.event(actor, 'task.handoff', taskId, { epoch: claim.epoch, fields: changed });

      const view = this.handoffOf(taskId);
      if (!view) throw new OpenTaskError('E_INTERNAL', 'handoff vanished inside its own transaction');
      return view;
    });
  }

  releaseTask(actor: Actor, taskId: number, opts: { reason?: string } = {}): TaskView {
    return this.tx(() => {
      const row = this.row(taskId);
      const claim = this.activeClaim(taskId);
      if (!claim) throw new OpenTaskError('E_INVALID_TRANSITION', `task ${taskId} has no active claim`, { taskId });
      const own = claim.agent_id === actor.id;
      if (!own && actor.kind === 'agent') {
        throw new OpenTaskError('E_NOT_OWNER', `task ${taskId} is held by ${claim.agent_id}`, { taskId, heldBy: claim.agent_id });
      }
      assertCan(actor, own ? 'task.release' : 'claim.force_release', { ownsClaim: own });
      this.endClaim(claim, own ? 'released' : 'reassigned');
      this.setStatus(row, 'todo');
      this.event(actor, 'claim.released', taskId, { reason: opts.reason ?? null, forced: !own, heldBy: claim.agent_id });
      return this.view(this.row(taskId));
    });
  }

  blockTask(actor: Actor, taskId: number, reason: string): TaskView {
    if (!reason.trim()) throw new OpenTaskError('E_INVALID_INPUT', 'say what is blocking the task');
    return this.tx(() => {
      const row = this.row(taskId);
      const claim = this.activeClaim(taskId);
      if (claim) {
        const own = claim.agent_id === actor.id;
        if (!own && actor.kind === 'agent') {
          throw new OpenTaskError('E_NOT_OWNER', `task ${taskId} is held by ${claim.agent_id}`, { taskId, heldBy: claim.agent_id });
        }
        assertCan(actor, 'task.block', { ownsClaim: own });
        this.endClaim(claim, 'blocked');
      } else {
        assertCan(actor, 'task.block', { ownsClaim: false });
      }
      this.setStatus(row, 'blocked', reason.trim());
      this.event(actor, 'task.blocked', taskId, { reason: reason.trim() });
      return this.view(this.row(taskId));
    });
  }

  unblockTask(actor: Actor, taskId: number): TaskView {
    assertCan(actor, 'task.unblock');
    return this.tx(() => {
      const row = this.row(taskId);
      this.setStatus(row, 'todo');
      this.event(actor, 'task.unblocked', taskId, {});
      return this.view(this.row(taskId));
    });
  }

  private verifyCommands(taskId: number, withDeps: boolean): Array<{ taskId: number; cmd: string }> {
    const plan: Array<{ taskId: number; cmd: string }> = [];
    if (withDeps) {
      for (const depId of this.depsOf(taskId)) {
        const dep = this.row(depId);
        const cmd = dep.verify_cmd?.trim();
        if (cmd && this.effectiveDone(depId)) plan.push({ taskId: depId, cmd });
      }
    }
    const own = this.row(taskId);
    const ownCmd = own.verify_cmd?.trim();
    if (ownCmd) plan.push({ taskId, cmd: ownCmd });
    return plan;
  }

  /** Run every planned command, in order, and keep the end of each output. */
  private runEvidence(plan: Array<{ taskId: number; cmd: string }>, cwd: string): Evidence {
    const runs: VerifyRun[] = plan.map(({ taskId, cmd }) => ({
      taskId,
      cmd,
      cwd,
      ...this.verifyRunner({ taskId, cmd, cwd, timeoutMs: this.verifyTimeoutMs }),
    }));
    const passed = runs.every((r) => r.exitCode === 0 && !r.timedOut);
    return { status: passed ? 'passed' : 'failed', ranAt: this.clock.now(), runs };
  }

  /**
   * The holder hands the work over for review. The verify command runs first, outside
   * any transaction, in the holder's worktree. A failure rejects the submit unless the
   * gate is off; either way the human still decides (ADR 0006, 0012).
   */
  submitTask(actor: Actor, taskId: number, opts: SubmitOptions = {}): TaskView {
    const claim = this.ownedClaim(actor, taskId);
    const selfReview = (opts.selfReview ?? '').trim();
    if (this.row(taskId).review_policy === 'self' && !selfReview) {
      throw new OpenTaskError(
        'E_INVALID_INPUT',
        `task ${taskId} needs a self-review before it can be submitted: say what you checked against each acceptance criterion (--self-review "...")`,
        { taskId, reviewPolicy: 'self' },
      );
    }
    const now = this.clock.now();
    const cwd = claim.worktree ?? process.cwd();
    const plan = opts.verify === false ? [] : this.verifyCommands(taskId, opts.withDeps === true);

    let evidence: Evidence;
    if (opts.verify === false) {
      evidence = { status: 'skipped', ranAt: now, runs: [] };
    } else if (plan.length === 0) {
      evidence = { status: 'none', ranAt: now, runs: [] };
    } else {
      evidence = this.runEvidence(plan, cwd);
    }

    if (evidence.status === 'failed' && this.verifyGate) {
      const failed = evidence.runs.find((r) => r.timedOut || r.exitCode !== 0);
      const why = failed?.timedOut ? 'timed out' : `exited with ${failed?.exitCode ?? 'no status'}`;
      throw new OpenTaskError(
        'E_VERIFY_FAILED',
        `verify failed for task ${taskId} (${failed?.cmd ?? 'unknown command'}, ${why}); the task stays in progress`,
        { taskId, evidence },
      );
    }

    return this.tx(() => {
      const row = this.row(taskId);
      const fresh = this.ownedClaim(actor, taskId);
      if (fresh.id !== claim.id) {
        throw new OpenTaskError('E_NOT_OWNER', `the claim on task ${taskId} changed while verification ran; submit again`, {
          taskId,
        });
      }
      assertCan(actor, 'task.submit', { ownsClaim: true });
      this.endClaim(fresh, 'submitted');
      this.setStatus(row, 'review');
      const escalated = row.review_policy === 'peer' && row.review_rounds >= this.maxPeerRounds;
      this.run('UPDATE task SET evidence = ?, review_escalated = ? WHERE id = ?', JSON.stringify(evidence), escalated ? 1 : 0, taskId);
      if (row.review_policy === 'self') this.addReview({ ...row, evidence: JSON.stringify(evidence) }, 'self', actorRef(actor), 'pass', selfReview);
      this.event(actor, 'task.submitted', taskId, {
        summary: opts.summary ?? null,
        ...(row.review_policy === 'self' ? { selfReview } : {}),
        evidence: {
          status: evidence.status,
          runs: evidence.runs.map((r) => ({ taskId: r.taskId, exitCode: r.exitCode, timedOut: r.timedOut, sha: r.sha })),
        },
      });
      if (escalated) {
        this.event(SYSTEM, 'task.escalated', taskId, { rounds: row.review_rounds, reason: 'peer review did not converge' });
      }
      return this.view(this.row(taskId));
    });
  }

  private checkPolicy(policy: string): void {
    if (!(REVIEW_POLICIES as readonly string[]).includes(policy)) {
      throw new OpenTaskError('E_INVALID_INPUT', `review policy must be one of ${REVIEW_POLICIES.join(', ')}`, { policy });
    }
  }

  /**
   * Decide a task in review. A human always may: approve makes it done, reject sends it back
   * to the queue. An agent may only when the task's policy is `peer`, the task has not been
   * escalated, the agent neither submitted nor ever worked on it, and (to approve) the
   * verification did not fail or get skipped. The human delegated that decision by choosing
   * the policy (ADR 0014); a human can still overrule at any point.
   */
  reviewTask(actor: Actor, taskId: number, decision: 'approve' | 'reject', comment?: string): TaskView {
    if (actor.kind === 'agent') return this.peerReview(actor, taskId, decision, comment);
    assertCan(actor, 'task.review');
    return this.tx(() => {
      const row = this.row(taskId);
      if (row.status !== 'review') {
        throw new OpenTaskError('E_INVALID_TRANSITION', `task ${taskId} is ${row.status}, not in review`, { taskId });
      }
      this.addReview(row, 'human', actorRef(actor), decision, (comment ?? '').trim());
      this.setStatus(row, decision === 'approve' ? 'done' : 'todo');
      this.event(actor, 'task.reviewed', taskId, {
        decision,
        comment: comment ?? null,
        by: 'human',
        evidence: this.evidenceOf(row.evidence)?.status ?? 'none',
      });
      return this.view(this.row(taskId));
    });
  }

  private peerReview(actor: Actor, taskId: number, decision: 'approve' | 'reject', comment?: string): TaskView {
    assertCan(actor, 'task.peer_review');
    const text = (comment ?? '').trim();
    if (!text) {
      throw new OpenTaskError('E_INVALID_INPUT', 'a peer review needs a comment: say what you checked and what you found (-m "...")', { taskId });
    }
    return this.tx(() => {
      const row = this.row(taskId);
      if (row.status !== 'review') {
        throw new OpenTaskError('E_INVALID_TRANSITION', `task ${taskId} is ${row.status}, not in review`, { taskId });
      }
      const deny = (why: string): never => {
        throw new OpenTaskError('E_FORBIDDEN', why, { taskId, action: 'task.peer_review', actor: actorRef(actor) });
      };
      if (row.review_policy !== 'peer') deny(`task ${taskId} is not open to peer review (review policy: ${row.review_policy}); a human decides`);
      if (row.review_escalated === 1) deny(`task ${taskId} was escalated to a human after ${row.review_rounds} peer rounds`);
      if (this.submittedClaim(taskId)?.agent_id === actor.id) deny('you submitted this work; another agent must review it');
      if (this.one('SELECT 1 AS x FROM claim WHERE task_id = ? AND agent_id = ? LIMIT 1', taskId, actor.id)) {
        deny(`you worked on task ${taskId}; an agent that did not must review it`);
      }
      const evidence = this.evidenceOf(row.evidence);
      if (decision === 'approve' && evidence && (evidence.status === 'failed' || evidence.status === 'skipped')) {
        deny(`verification ${evidence.status} for task ${taskId}; only a human can approve it`);
      }
      this.upsertAgent(actor);
      this.addReview(row, 'peer', actorRef(actor), decision, text);
      if (decision === 'reject') this.run('UPDATE task SET review_rounds = review_rounds + 1 WHERE id = ?', taskId);
      this.setStatus(row, decision === 'approve' ? 'done' : 'todo');
      this.event(actor, 'task.reviewed', taskId, {
        decision,
        comment: text,
        by: 'peer',
        round: row.review_rounds + 1,
        evidence: evidence?.status ?? 'none',
      });
      return this.view(this.row(taskId));
    });
  }

  /**
   * Tasks waiting for a decision. A human sees every task in review. An agent sees only
   * those it may decide as a peer: policy peer, not escalated, and work it did not touch.
   */
  reviewQueue(actor: Actor): TaskView[] {
    const inReview = this.listTasks({ status: ['review'] });
    if (actor.kind === 'human') return inReview;
    if (actor.kind !== 'agent') return [];
    return inReview.filter((t) => {
      if (t.review.awaiting !== 'peer') return false;
      return !this.one('SELECT 1 AS x FROM claim WHERE task_id = ? AND agent_id = ? LIMIT 1', t.id, actor.id);
    });
  }

  /** Every review of a task, oldest first. */
  reviews(taskId: number): ReviewView[] {
    this.row(taskId);
    return this.all<{
      id: number; task_id: number; epoch: number; round: number; kind: ReviewView['kind']; reviewer: string;
      verdict: ReviewView['verdict']; comment: string; evidence: ReviewView['evidence']; created_at: number;
    }>('SELECT * FROM review WHERE task_id = ? ORDER BY id', taskId).map((r) => ({
      id: r.id,
      taskId: r.task_id,
      epoch: r.epoch,
      round: r.round,
      kind: r.kind,
      reviewer: r.reviewer,
      verdict: r.verdict,
      comment: r.comment,
      evidence: r.evidence,
      createdAt: r.created_at,
    }));
  }

  // ------------------------------------------------------------------- reaper

  private reapInTx(): ReapedClaim[] {
    const now = this.clock.now();
    const expired = this.all<ClaimRow>('SELECT * FROM claim WHERE released_at IS NULL AND lease_expires_at <= ?', now);
    const reaped: ReapedClaim[] = [];
    for (const c of expired) {
      this.endClaim(c, 'expired');
      const task = this.row(c.task_id);
      if (task.status === 'in_progress') this.setStatus(task, 'todo');
      this.event(SYSTEM, 'claim.expired', c.task_id, {
        agent: c.agent_id,
        epoch: c.epoch,
        worktree: c.worktree,
        leaseExpiredAt: c.lease_expires_at,
      });
      reaped.push({ taskId: c.task_id, agentId: c.agent_id, epoch: c.epoch });
    }
    return reaped;
  }

  /** Active claims whose holder worktree is not on disk (claims without a worktree are ignored). */
  private orphanClaims(): Array<ClaimRow & { worktree: string }> {
    return this.all<ClaimRow>('SELECT * FROM claim WHERE released_at IS NULL AND worktree IS NOT NULL').filter(
      (c): c is ClaimRow & { worktree: string } => c.worktree !== null && !existsSync(c.worktree),
    );
  }

  /**
   * Release claims whose worktree disappeared, before the lease runs out. The claim
   * column accepts only the released reasons the schema knows; the event records why.
   */
  private releaseOrphanClaims(actor: Actor): ReapedClaim[] {
    const reaped: ReapedClaim[] = [];
    for (const c of this.orphanClaims()) {
      const task = this.row(c.task_id);
      this.endClaim(c, 'reassigned');
      if (task.status === 'in_progress') this.setStatus(task, 'todo');
      this.event(actor, 'claim.released', c.task_id, {
        reason: 'worktree_missing',
        agent: c.agent_id,
        epoch: c.epoch,
        worktree: c.worktree,
        forced: true,
      });
      reaped.push({ taskId: c.task_id, agentId: c.agent_id, epoch: c.epoch });
    }
    return reaped;
  }

  /**
   * Release active claims whose recorded worktree no longer exists. A human triggers it
   * (the lazy reaper also does it as SYSTEM); an agent is refused, like any forced release.
   */
  reapOrphans(actor: Actor): ReapedClaim[] {
    assertCan(actor, actor.kind === 'system' ? 'claim.reap' : 'claim.force_release');
    return this.tx(() => this.releaseOrphanClaims(actor));
  }

  /**
   * Return tasks whose lease ran out to the queue, and release claims left behind by a
   * deleted worktree. There is no background process: this runs at the start of every
   * claim and every read of the ready queue, and through `opentask reap`.
   * A slow agent is only displaced when somebody else actually wants its task.
   */
  reapExpired(): ReapedClaim[] {
    const now = this.clock.now();
    const due = this.one<{ x: number }>(
      'SELECT 1 AS x FROM claim WHERE released_at IS NULL AND lease_expires_at <= ? LIMIT 1',
      now,
    );
    // Cheap pre-check, like the lease probe above: only take the write lock when there
    // is something to do. The authoritative read happens again inside the transaction.
    const orphanDue = this.orphanClaims().length > 0;
    if (!due && !orphanDue) return [];
    return this.tx(() => [...this.reapInTx(), ...this.releaseOrphanClaims(SYSTEM)]);
  }
}
