import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { HUMAN, SYSTEM, agentActor } from '../src/core/index.js';
import { makeEngine } from './helpers/make.js';

const oc1 = agentActor('opencode#1', 'opencode');
const oc2 = agentActor('opencode#2', 'opencode');
const cl = agentActor('claude', 'claude');

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? 'THROWN_NON_ERROR';
  }
  return 'NO_ERROR';
}

describe('task creation', () => {
  it('humans create todo tasks, agents create drafts', () => {
    const { engine } = makeEngine();
    expect(engine.createTask(HUMAN, { title: 'a' }).status).toBe('todo');
    expect(engine.createTask(oc1, { title: 'b' }).status).toBe('draft');
    expect(engine.createTask(HUMAN, { title: 'c', draft: true }).status).toBe('draft');
  });

  it('rejects an empty title and a bad priority', () => {
    const { engine } = makeEngine();
    expect(code(() => engine.createTask(HUMAN, { title: '  ' }))).toBe('E_INVALID_INPUT');
    expect(code(() => engine.createTask(HUMAN, { title: 'x', priority: 9 }))).toBe('E_INVALID_INPUT');
  });

  it('a draft cannot be claimed until a human approves it', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(oc1, { title: 'proposal' });
    expect(code(() => engine.claimTask(oc2, t.id))).toBe('E_INVALID_TRANSITION');
    engine.approveTask(HUMAN, t.id);
    expect(engine.claimTask(oc2, t.id).task.status).toBe('in_progress');
  });

  it('an agent cannot approve', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(oc1, { title: 'proposal' });
    expect(code(() => engine.approveTask(oc1, t.id))).toBe('E_FORBIDDEN');
  });
});

describe('dependencies and readiness', () => {
  it('a task is not ready until what it depends on is done', () => {
    const { engine } = makeEngine();
    const schema = engine.createTask(HUMAN, { title: 'schema' });
    const api = engine.createTask(HUMAN, { title: 'api', dependsOn: [schema.id] });

    expect(engine.readyTasks().map((t) => t.id)).toEqual([schema.id]);
    expect(code(() => engine.claimTask(oc1, api.id))).toBe('E_NOT_READY');

    engine.claimTask(oc1, schema.id);
    engine.submitTask(oc1, schema.id);
    expect(engine.getTask(api.id).ready).toBe(false); // in review is not done
    engine.reviewTask(HUMAN, schema.id, 'approve');

    expect(engine.getTask(api.id).ready).toBe(true);
    expect(engine.claimTask(cl, api.id).task.status).toBe('in_progress');
  });

  it('independent tasks can be worked in parallel', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a', files: ['src/a/**'] });
    const b = engine.createTask(HUMAN, { title: 'b', files: ['src/b/**'] });
    engine.claimTask(oc1, a.id);
    engine.claimTask(cl, b.id);
    expect(engine.summary().activeAgents).toBe(2);
  });

  it('refuses cycles, direct and indirect', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a' });
    const b = engine.createTask(HUMAN, { title: 'b', dependsOn: [a.id] });
    const c = engine.createTask(HUMAN, { title: 'c', dependsOn: [b.id] });
    expect(code(() => engine.addDependency(HUMAN, a.id, a.id))).toBe('E_CYCLE');
    expect(code(() => engine.addDependency(HUMAN, a.id, b.id))).toBe('E_CYCLE');
    expect(code(() => engine.addDependency(HUMAN, a.id, c.id))).toBe('E_CYCLE');
  });

  it('a cancelled dependency keeps its dependents waiting', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a' });
    const b = engine.createTask(HUMAN, { title: 'b', dependsOn: [a.id] });
    engine.cancelTask(HUMAN, a.id);
    expect(engine.getTask(b.id).ready).toBe(false);
    expect(engine.getTask(b.id).waitingOn).toEqual([a.id]);
  });
});

describe('containers', () => {
  it('cannot be claimed, and roll up from their children', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(HUMAN, { title: 'auth system' });
    const k1 = engine.createTask(HUMAN, { title: 'schema', parentId: parent.id });
    const k2 = engine.createTask(HUMAN, { title: 'api', parentId: parent.id });

    expect(code(() => engine.claimTask(oc1, parent.id))).toBe('E_CONTAINER');
    expect(engine.getTask(parent.id).progress).toEqual({ done: 0, total: 2 });

    engine.claimTask(oc1, k1.id);
    expect(engine.getTask(parent.id).effectiveStatus).toBe('in_progress');

    engine.submitTask(oc1, k1.id);
    engine.reviewTask(HUMAN, k1.id, 'approve');
    engine.claimTask(oc1, k2.id);
    engine.submitTask(oc1, k2.id);
    engine.reviewTask(HUMAN, k2.id, 'approve');
    expect(engine.getTask(parent.id).effectiveStatus).toBe('done');
  });

  it('a task depending on a container waits for all of its children', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(HUMAN, { title: 'backend' });
    const k = engine.createTask(HUMAN, { title: 'k', parentId: parent.id });
    const ui = engine.createTask(HUMAN, { title: 'ui', dependsOn: [parent.id] });
    expect(engine.getTask(ui.id).ready).toBe(false);
    engine.claimTask(oc1, k.id);
    engine.submitTask(oc1, k.id);
    engine.reviewTask(HUMAN, k.id, 'approve');
    expect(engine.getTask(ui.id).ready).toBe(true);
  });

  it('cancelling a parent cancels its subtree and ends their claims', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(HUMAN, { title: 'p' });
    const k = engine.createTask(HUMAN, { title: 'k', parentId: parent.id });
    engine.claimTask(oc1, k.id);
    engine.cancelTask(HUMAN, parent.id);
    expect(engine.getTask(k.id).status).toBe('cancelled');
    expect(engine.getTask(k.id).claim).toBeNull();
  });
});

describe('agent proposals under a human task', () => {
  it('a draft subtask does not change the parent until a human approves it', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(HUMAN, { title: 'human task', files: ['src/**'] });
    expect(engine.getTask(parent.id).ready).toBe(true);

    const proposal = engine.createTask(oc1, { title: 'follow-up idea', parentId: parent.id });
    expect(proposal.status).toBe('draft');
    expect(engine.getTask(parent.id).isContainer).toBe(false);
    expect(engine.getTask(parent.id).ready).toBe(true);
    expect(engine.claimTask(cl, parent.id).task.status).toBe('in_progress');
  });

  it('approving the subtask turns the parent into a container', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(HUMAN, { title: 'human task' });
    const proposal = engine.createTask(oc1, { title: 'follow-up', parentId: parent.id });
    engine.approveTask(HUMAN, proposal.id);
    expect(engine.getTask(parent.id).isContainer).toBe(true);
    expect(engine.getTask(parent.id).ready).toBe(false);
    expect(code(() => engine.claimTask(cl, parent.id))).toBe('E_CONTAINER');
  });

  it('drafts under a draft parent still count, so a plan reads as one tree', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(oc1, { title: 'plan' });
    engine.createTask(oc1, { title: 'step 1', parentId: parent.id });
    engine.createTask(oc1, { title: 'step 2', parentId: parent.id });
    const v = engine.getTask(parent.id);
    expect(v.isContainer).toBe(true);
    expect(v.progress).toEqual({ done: 0, total: 2 });
    expect(v.effectiveStatus).toBe('draft');
    engine.approveTask(HUMAN, parent.id, { recursive: true });
    expect(engine.getTask(parent.id).status).toBe('todo');
    expect(engine.readyTasks()).toHaveLength(2);
  });
});

describe('summary', () => {
  it('counts work items, not the containers that group them', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(HUMAN, { title: 'feature' });
    const a = engine.createTask(HUMAN, { title: 'a', parentId: parent.id });
    engine.createTask(HUMAN, { title: 'b', parentId: parent.id });
    engine.claimTask(oc1, a.id);
    engine.submitTask(oc1, a.id);
    engine.reviewTask(HUMAN, a.id, 'approve');

    const s = engine.summary();
    expect(s.total).toBe(2);
    expect(s.containers).toBe(1);
    expect(s.byStatus.done).toBe(1);
    expect(s.byStatus.todo).toBe(1);
    expect(s.ready).toBe(1);
  });
});

describe('claims', () => {
  it('only one agent holds a task', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    expect(code(() => engine.claimTask(oc2, t.id))).toBe('E_CLAIMED');
  });

  it('honours an assignee hint by name or provider', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't', assigneeHint: 'claude' });
    expect(code(() => engine.claimTask(oc1, t.id))).toBe('E_NOT_ASSIGNED');
    expect(engine.claimTask(cl, t.id).claim.agentId).toBe('claude');
  });

  it('refuses overlapping file scopes between different tasks', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a', files: ['src/api/**'] });
    const b = engine.createTask(HUMAN, { title: 'b', files: ['src/api/auth.ts'] });
    const c = engine.createTask(HUMAN, { title: 'c', files: ['src/ui/**'] });
    engine.claimTask(oc1, a.id);
    expect(code(() => engine.claimTask(cl, b.id))).toBe('E_SCOPE_CONFLICT');
    expect(engine.claimTask(cl, c.id).claim.scope).toEqual(['src/ui/**']);
  });

  it('a conflict is released together with the claim', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a', files: ['src/api/**'] });
    const b = engine.createTask(HUMAN, { title: 'b', files: ['src/api/auth.ts'] });
    engine.claimTask(oc1, a.id);
    engine.releaseTask(oc1, a.id);
    expect(engine.claimTask(cl, b.id).task.status).toBe('in_progress');
  });

  it('warns when a claim declares no files', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    expect(engine.claimTask(oc1, t.id).warnings).toContain('no_file_scope');
  });

  it('files given at claim time override the contract scope', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't', files: ['src/**'] });
    expect(engine.claimTask(oc1, t.id, { files: ['src/only/**'] }).claim.scope).toEqual(['src/only/**']);
  });

  it('epoch counts up with every new claim on the same task', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    expect(engine.claimTask(oc1, t.id).claim.epoch).toBe(1);
    engine.releaseTask(oc1, t.id);
    expect(engine.claimTask(oc2, t.id).claim.epoch).toBe(2);
  });
});

describe('leases and recovery', () => {
  it('an expired lease returns the task to the queue when someone claims', () => {
    const { engine, clock } = makeEngine({ defaultLeaseSec: 600 });
    const t = engine.createTask(HUMAN, { title: 't', files: ['src/**'] });
    engine.claimTask(oc1, t.id);

    clock.advance(599);
    expect(code(() => engine.claimTask(oc2, t.id))).toBe('E_CLAIMED');

    clock.advance(2);
    const r = engine.claimTask(oc2, t.id);
    expect(r.claim.agentId).toBe('opencode#2');
    expect(r.claim.epoch).toBe(2);
    expect(r.previous).toMatchObject({ agentId: 'opencode#1', reason: 'expired' });
  });

  it('the old holder is told its lease is gone and cannot act on the task', () => {
    const { engine, clock } = makeEngine({ defaultLeaseSec: 60 });
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    clock.advance(120);
    engine.claimTask(oc2, t.id);
    for (const fn of [
      () => engine.touch(oc1, t.id),
      () => engine.submitTask(oc1, t.id),
      () => engine.releaseTask(oc1, t.id),
      () => engine.addNote(oc1, t.id, 'still here'),
    ]) {
      expect(code(fn)).toBe('E_NOT_OWNER');
    }
  });

  it('the old holder gets an explanation when nobody has taken over yet', () => {
    const { engine, clock } = makeEngine({ defaultLeaseSec: 60 });
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    clock.advance(120);
    engine.reapExpired();
    expect(() => engine.touch(oc1, t.id)).toThrow(/expired/);
  });

  it('touching and noting renew the lease', () => {
    const { engine, clock } = makeEngine({ defaultLeaseSec: 100 });
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    clock.advance(90);
    engine.addNote(oc1, t.id, 'progress');
    clock.advance(90);
    expect(engine.getTask(t.id).stale).toBe(false);
    engine.touch(oc1, t.id);
    clock.advance(99);
    expect(engine.getTask(t.id).claim?.agentId).toBe('opencode#1');
  });

  it('a stale task is flagged before it is reaped, and reaping leaves a system event', () => {
    const { engine, clock } = makeEngine({ defaultLeaseSec: 60 });
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    clock.advance(61);
    expect(engine.getTask(t.id).stale).toBe(true);
    expect(engine.readyTasks().map((x) => x.id)).toEqual([t.id]);
    expect(engine.events({ taskId: t.id }).some((e) => e.type === 'claim.expired' && e.actor === 'system')).toBe(true);
  });

  it('flags a changed contract on the next touch', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't', files: ['src/**'] });
    engine.claimTask(oc1, t.id);
    expect(engine.touch(oc1, t.id).contractChanged).toBe(false);
    engine.updateTask(HUMAN, t.id, { contract: { objective: 'new direction' } });
    expect(engine.touch(oc1, t.id).contractChanged).toBe(true);
    expect(engine.touch(oc1, t.id).contractChanged).toBe(false);
  });
});

describe('orphan claims', () => {
  function goneWorktree(): string {
    const dir = mkdtempSync(path.join(tmpdir(), 'opentask-gone-'));
    rmSync(dir, { recursive: true, force: true });
    return dir;
  }

  it('a human releases a claim whose worktree is gone and the task returns to todo', () => {
    const { engine } = makeEngine();
    const worktree = goneWorktree();
    const t = engine.createTask(HUMAN, { title: 'orphan', files: ['src/**'] });
    engine.claimTask(oc1, t.id, { worktree });

    const reaped = engine.reapOrphans(HUMAN);
    expect(reaped).toEqual([{ taskId: t.id, agentId: 'opencode#1', epoch: 1 }]);

    const v = engine.getTask(t.id);
    expect(v.status).toBe('todo');
    expect(v.claim).toBeNull();
    expect(v.ready).toBe(true);

    const released = engine.events({ taskId: t.id, limit: 20 }).find((e) => e.type === 'claim.released');
    expect(released?.payload).toMatchObject({
      reason: 'worktree_missing',
      agent: 'opencode#1',
      epoch: 1,
      worktree,
    });
  });

  it('the lazy reaper does the same, so "opentask reap" reaches orphan claims', () => {
    const { engine } = makeEngine();
    const worktree = goneWorktree();
    const t = engine.createTask(HUMAN, { title: 'orphan', files: ['src/**'] });
    engine.claimTask(oc1, t.id, { worktree });

    expect(engine.reapExpired().map((r) => r.taskId)).toEqual([t.id]);
    expect(engine.getTask(t.id).status).toBe('todo');
    expect(
      engine.events({ taskId: t.id }).some((e) => e.type === 'claim.released' && e.payload.reason === 'worktree_missing'),
    ).toBe(true);
    // Idempotent: nothing is left to release.
    expect(engine.reapExpired()).toEqual([]);
  });

  it('leaves a live worktree and a claim without a worktree alone', () => {
    const { engine } = makeEngine();
    const live = mkdtempSync(path.join(tmpdir(), 'opentask-live-'));
    try {
      const withWorktree = engine.createTask(HUMAN, { title: 'live', files: ['src/live/**'] });
      const without = engine.createTask(HUMAN, { title: 'no path', files: ['src/none/**'] });
      engine.claimTask(oc1, withWorktree.id, { worktree: live });
      engine.claimTask(cl, without.id);

      expect(engine.reapExpired()).toEqual([]);
      expect(engine.getTask(withWorktree.id).status).toBe('in_progress');
      expect(engine.getTask(withWorktree.id).claim?.agentId).toBe('opencode#1');
      expect(engine.getTask(without.id).status).toBe('in_progress');
      expect(engine.getTask(without.id).claim?.agentId).toBe('claude');
    } finally {
      rmSync(live, { recursive: true, force: true });
    }
  });

  it('agents are refused; humans and the internal system actor are allowed', () => {
    const { engine } = makeEngine();
    const worktree = goneWorktree();
    const t = engine.createTask(HUMAN, { title: 'orphan', files: ['src/**'] });
    engine.claimTask(oc1, t.id, { worktree });

    expect(code(() => engine.reapOrphans(oc1))).toBe('E_FORBIDDEN');
    expect(engine.getTask(t.id).status).toBe('in_progress');

    expect(engine.reapOrphans(SYSTEM).map((r) => r.taskId)).toEqual([t.id]);
    expect(engine.getTask(t.id).status).toBe('todo');
    expect(engine.getTask(t.id).claim).toBeNull();
  });
});

describe('release, block, submit, review', () => {
  it('a human can take a task from an agent, an agent cannot take from another', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    expect(code(() => engine.releaseTask(oc2, t.id))).toBe('E_NOT_OWNER');
    const v = engine.releaseTask(HUMAN, t.id, { reason: 'wrong approach' });
    expect(v.status).toBe('todo');
    expect(v.claim).toBeNull();
  });

  it('a blocked task leaves the queue until a human unblocks it', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    const v = engine.blockTask(oc1, t.id, 'needs an API key');
    expect(v.status).toBe('blocked');
    expect(v.blockedReason).toBe('needs an API key');
    expect(engine.readyTasks()).toHaveLength(0);
    expect(code(() => engine.unblockTask(oc1, t.id))).toBe('E_FORBIDDEN');
    expect(engine.unblockTask(HUMAN, t.id).ready).toBe(true);
  });

  it('with the default policy only a human can mark work done, and only from review', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    expect(code(() => engine.reviewTask(oc1, t.id, 'approve', 'my own work'))).toBe('E_INVALID_TRANSITION');
    expect(code(() => engine.reviewTask(HUMAN, t.id, 'approve'))).toBe('E_INVALID_TRANSITION');
    engine.submitTask(oc1, t.id, { summary: '14 tests pass' });
    expect(engine.getTask(t.id).status).toBe('review');
    expect(code(() => engine.reviewTask(oc1, t.id, 'approve', 'my own work'))).toBe('E_FORBIDDEN');
    expect(code(() => engine.reviewTask(oc2, t.id, 'approve', 'looks fine'))).toBe('E_FORBIDDEN');
    expect(engine.getTask(t.id).status).toBe('review');
    expect(engine.reviewTask(HUMAN, t.id, 'approve').status).toBe('done');
  });

  it('a rejected task returns to the queue and keeps its history', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    engine.submitTask(oc1, t.id);
    const v = engine.reviewTask(HUMAN, t.id, 'reject', 'missing the refresh flow');
    expect(v.status).toBe('todo');
    expect(v.ready).toBe(true);
    const types = engine.events({ taskId: t.id, limit: 20 }).map((e) => e.type);
    expect(types).toContain('task.reviewed');
    expect(types).toContain('task.submitted');
  });

  it('done and cancelled tasks can be reopened by a human only', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.cancelTask(HUMAN, t.id);
    expect(code(() => engine.reopenTask(oc1, t.id))).toBe('E_FORBIDDEN');
    expect(engine.reopenTask(HUMAN, t.id).status).toBe('todo');
  });

  it('every state change is recorded as an event', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    engine.addNote(oc1, t.id, 'halfway');
    engine.submitTask(oc1, t.id);
    engine.reviewTask(HUMAN, t.id, 'approve');
    expect(engine.events({ taskId: t.id, limit: 20 }).map((e) => e.type).reverse()).toEqual([
      'task.created',
      'claim.acquired',
      'task.note',
      'task.submitted',
      'task.reviewed',
    ]);
  });
});

describe('what agents may edit', () => {
  it('an agent can shape its own draft but not a human task', () => {
    const { engine } = makeEngine();
    const mine = engine.createTask(oc1, { title: 'mine' });
    const theirs = engine.createTask(HUMAN, { title: 'theirs' });
    expect(engine.updateTask(oc1, mine.id, { title: 'renamed' }).title).toBe('renamed');
    expect(code(() => engine.updateTask(oc1, theirs.id, { title: 'hijack' }))).toBe('E_FORBIDDEN');
    expect(code(() => engine.updateTask(oc2, mine.id, { title: 'hijack' }))).toBe('E_FORBIDDEN');
  });

  it('an agent cannot change dependencies of a human task', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a' });
    const b = engine.createTask(HUMAN, { title: 'b' });
    expect(code(() => engine.addDependency(oc1, b.id, a.id))).toBe('E_FORBIDDEN');
  });

  it('the system actor can do nothing except recover leases', () => {
    const { engine } = makeEngine();
    expect(code(() => engine.createTask(SYSTEM, { title: 'x' }))).toBe('E_FORBIDDEN');
  });
});

describe('finding your own work again', () => {
  it('heldBy lists what an agent holds, including a lease that ran out unnoticed', () => {
    const { engine, clock } = makeEngine({ defaultLeaseSec: 60 });
    const a = engine.createTask(HUMAN, { title: 'a', files: ['a/**'] });
    const b = engine.createTask(HUMAN, { title: 'b', files: ['b/**'] });
    engine.claimTask(oc1, a.id);
    engine.claimTask(cl, b.id);
    expect(engine.heldBy('opencode#1').map((t) => t.id)).toEqual([a.id]);

    clock.advance(500);
    const mine = engine.heldBy('opencode#1');
    expect(mine).toHaveLength(1);
    expect(mine[0]?.stale).toBe(true);
    // nobody wanted the task, so the original holder can still carry on
    expect(engine.touch(oc1, a.id).leaseExpiresAt).toBeGreaterThan(clock.now());
    expect(engine.heldBy('opencode#1')[0]?.stale).toBe(false);
  });

  it('is empty once the work is submitted', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 't' });
    engine.claimTask(oc1, t.id);
    engine.submitTask(oc1, t.id);
    expect(engine.heldBy('opencode#1')).toEqual([]);
  });
});
