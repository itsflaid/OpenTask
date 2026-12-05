import { describe, expect, it } from 'vitest';
import { Engine, HUMAN, SYSTEM, agentActor } from '../src/core/index.js';
import { openDb } from '../src/db/open.js';
import { FakeClock, makeEngine } from './helpers/make.js';

const author = agentActor('opencode#1', 'opencode');
const peer = agentActor('claude', 'claude');
const other = agentActor('codex', 'codex');

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? 'THROWN_NON_ERROR';
  }
  return 'NO_ERROR';
}

/** A task with the given policy, submitted by `author` with passing (no command) evidence. */
function submitted(policy: 'human' | 'peer' | 'self', opts: { maxPeerRounds?: number } = {}) {
  const clock = new FakeClock();
  const engine = new Engine(openDb(':memory:'), { clock, ...opts });
  const t = engine.createTask(HUMAN, { title: 'Cart API', reviewPolicy: policy, contract: { acceptance: ['add works'] } });
  const submit = (): void => {
    engine.claimTask(author, t.id);
    engine.submitTask(author, t.id, { summary: 'done', selfReview: policy === 'self' ? 'add works: tested' : undefined });
  };
  submit();
  return { engine, clock, id: t.id, submit };
}

describe('review policy: who may set it', () => {
  it('defaults to human, and a human can choose peer or self', () => {
    const { engine } = makeEngine();
    expect(engine.createTask(HUMAN, { title: 'a' }).review.policy).toBe('human');
    expect(engine.createTask(HUMAN, { title: 'b', reviewPolicy: 'peer' }).review.policy).toBe('peer');
    expect(engine.createTask(HUMAN, { title: 'c', reviewPolicy: 'self' }).review.policy).toBe('self');
  });

  it('subtasks inherit the parent policy unless told otherwise', () => {
    const { engine } = makeEngine();
    const g = engine.createTask(HUMAN, { title: 'group', reviewPolicy: 'peer' });
    expect(engine.createTask(HUMAN, { title: 'x', parentId: g.id }).review.policy).toBe('peer');
    expect(engine.createTask(HUMAN, { title: 'y', parentId: g.id, reviewPolicy: 'human' }).review.policy).toBe('human');
    expect(engine.createTask(author, { title: 'proposal', parentId: g.id }).review.policy).toBe('peer');
  });

  it('an agent cannot choose a policy, on create or on its own draft', () => {
    const { engine } = makeEngine();
    expect(code(() => engine.createTask(author, { title: 'p', reviewPolicy: 'self' }))).toBe('E_FORBIDDEN');
    expect(code(() => engine.createTask(author, { title: 'p', reviewPolicy: 'human' }))).toBe('E_FORBIDDEN');
    const draft = engine.createTask(author, { title: 'mine' });
    expect(code(() => engine.updateTask(author, draft.id, { reviewPolicy: 'peer' }))).toBe('E_FORBIDDEN');
    expect(engine.getTask(draft.id).review.policy).toBe('human');
    expect(code(() => engine.updateTask(SYSTEM, draft.id, { reviewPolicy: 'peer' }))).toBe('E_FORBIDDEN');
  });

  it('rejects an unknown policy', () => {
    const { engine } = makeEngine();
    expect(code(() => engine.createTask(HUMAN, { title: 'a', reviewPolicy: 'robot' as 'peer' }))).toBe('E_INVALID_INPUT');
    const t = engine.createTask(HUMAN, { title: 'b' });
    expect(code(() => engine.updateTask(HUMAN, t.id, { reviewPolicy: 'robot' as 'peer' }))).toBe('E_INVALID_INPUT');
  });

  it('a human changes it with an edit that is logged, and it restarts the peer rounds', () => {
    const { engine, id, submit } = submitted('peer');
    engine.reviewTask(peer, id, 'reject', 'missing the clear test');
    expect(engine.getTask(id).review.rounds).toBe(1);
    engine.updateTask(HUMAN, id, { reviewPolicy: 'human' });
    expect(engine.getTask(id).review).toMatchObject({ policy: 'human', rounds: 0, escalated: false });
    expect(engine.events({ taskId: id, type: 'task.updated', limit: 5 })[0]?.payload.changed).toEqual(['reviewPolicy']);
    submit();
    expect(engine.getTask(id).review.awaiting).toBe('human');
  });
});

describe('review policy: human (the default)', () => {
  it('no agent can approve or reject', () => {
    const { engine, id } = submitted('human');
    expect(engine.getTask(id).review.awaiting).toBe('human');
    expect(code(() => engine.reviewTask(peer, id, 'approve', 'looks good'))).toBe('E_FORBIDDEN');
    expect(engine.getTask(id).status).toBe('review');
    expect(engine.reviewQueue(peer)).toEqual([]);
  });

  it('a human decides, and the decision is recorded', () => {
    const { engine, id } = submitted('human');
    engine.reviewTask(HUMAN, id, 'approve', 'ship it');
    expect(engine.getTask(id).status).toBe('done');
    expect(engine.reviews(id).map((r) => [r.kind, r.verdict, r.reviewer, r.comment])).toEqual([['human', 'approve', 'human', 'ship it']]);
  });

  it('system cannot decide', () => {
    const { engine, id } = submitted('human');
    expect(code(() => engine.reviewTask(SYSTEM, id, 'approve'))).toBe('E_FORBIDDEN');
  });
});

describe('review policy: peer', () => {
  it('another agent sees it in its queue and can approve it, which makes it done', () => {
    const { engine, id } = submitted('peer');
    expect(engine.getTask(id).review.awaiting).toBe('peer');
    expect(engine.reviewQueue(peer).map((t) => t.id)).toEqual([id]);
    const t = engine.reviewTask(peer, id, 'approve', 'ran the tests, add and clear work');
    expect(t.status).toBe('done');
    const [r] = engine.reviews(id);
    expect(r).toMatchObject({ kind: 'peer', verdict: 'approve', reviewer: 'agent:claude', round: 1 });
    const ev = engine.events({ taskId: id, type: 'task.reviewed', limit: 1 })[0];
    expect(ev).toMatchObject({ actor: 'agent:claude', payload: { by: 'peer', decision: 'approve' } });
  });

  it('the author cannot review their own work, nor can anyone who ever held the task', () => {
    const { engine, id, clock } = submitted('peer');
    expect(code(() => engine.reviewTask(author, id, 'approve', 'my own work is fine'))).toBe('E_FORBIDDEN');
    expect(engine.reviewQueue(author)).toEqual([]);
    // codex held the task earlier and gave it up before the author took it.
    const { engine: e2, id: id2 } = (() => {
      const e = new Engine(openDb(':memory:'), { clock });
      const t = e.createTask(HUMAN, { title: 't', reviewPolicy: 'peer' });
      e.claimTask(other, t.id);
      e.releaseTask(other, t.id);
      e.claimTask(author, t.id);
      e.submitTask(author, t.id, { summary: 'done' });
      return { engine: e, id: t.id };
    })();
    expect(code(() => e2.reviewTask(other, id2, 'approve', 'fine by me'))).toBe('E_FORBIDDEN');
    expect(e2.reviewQueue(other)).toEqual([]);
    expect(e2.reviewQueue(peer).map((t) => t.id)).toEqual([id2]);
    expect(engine.getTask(id).status).toBe('review');
  });

  it('needs a comment, for approve and for reject', () => {
    const { engine, id } = submitted('peer');
    expect(code(() => engine.reviewTask(peer, id, 'approve'))).toBe('E_INVALID_INPUT');
    expect(code(() => engine.reviewTask(peer, id, 'reject', '   '))).toBe('E_INVALID_INPUT');
    expect(engine.getTask(id).status).toBe('review');
  });

  it('a rejection sends it back with the comment and counts a round', () => {
    const { engine, id } = submitted('peer');
    engine.reviewTask(peer, id, 'reject', 'no test for clearing the cart');
    const t = engine.getTask(id);
    expect(t).toMatchObject({ status: 'todo' });
    expect(t.review).toMatchObject({ rounds: 1, escalated: false, awaiting: null });
    expect(engine.reviews(id)[0]).toMatchObject({ kind: 'peer', verdict: 'reject', comment: 'no test for clearing the cart' });
  });

  it('refuses approval when verification failed or was skipped, but allows a rejection', () => {
    const clock = new FakeClock();
    const engine = new Engine(openDb(':memory:'), { clock });
    const t = engine.createTask(HUMAN, { title: 'x', reviewPolicy: 'peer', verifyCmd: 'node -e "process.exit(0)"' });
    engine.claimTask(author, t.id);
    engine.submitTask(author, t.id, { summary: 'trust me', verify: false });
    expect(engine.getTask(t.id).evidence?.status).toBe('skipped');
    expect(code(() => engine.reviewTask(peer, t.id, 'approve', 'looks fine'))).toBe('E_FORBIDDEN');
    expect(engine.getTask(t.id).status).toBe('review');
    expect(engine.reviewTask(peer, t.id, 'reject', 'verification was skipped; run it').status).toBe('todo');
  });

  it('does not accept a decision on a task that is not in review', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'x', reviewPolicy: 'peer' });
    expect(code(() => engine.reviewTask(peer, t.id, 'approve', 'fine'))).toBe('E_INVALID_TRANSITION');
  });

  it('only one reviewer wins a race', () => {
    const { engine, id } = submitted('peer');
    expect(engine.reviewTask(peer, id, 'approve', 'ok').status).toBe('done');
    expect(code(() => engine.reviewTask(other, id, 'reject', 'too late'))).toBe('E_INVALID_TRANSITION');
    expect(engine.getTask(id).status).toBe('done');
  });

  it('after the round limit the task goes to a human, and peers are shut out', () => {
    const { engine, id, submit } = submitted('peer', { maxPeerRounds: 2 });
    engine.reviewTask(peer, id, 'reject', 'round one problem');
    submit();
    expect(engine.getTask(id).review.escalated).toBe(false);
    engine.reviewTask(other, id, 'reject', 'round two problem');
    submit();
    const t = engine.getTask(id);
    expect(t.status).toBe('review');
    expect(t.review).toMatchObject({ rounds: 2, escalated: true, awaiting: 'human' });
    expect(engine.events({ taskId: id, type: 'task.escalated', limit: 1 })).toHaveLength(1);
    expect(engine.reviewQueue(peer)).toEqual([]);
    expect(code(() => engine.reviewTask(peer, id, 'approve', 'fine now'))).toBe('E_FORBIDDEN');
    expect(engine.reviewTask(HUMAN, id, 'approve', 'I looked').status).toBe('done');
  });

  it('a human can always overrule', () => {
    const { engine, id } = submitted('peer');
    expect(engine.reviewTask(HUMAN, id, 'reject', 'not what I wanted').status).toBe('todo');
    expect(engine.reviews(id)[0]).toMatchObject({ kind: 'human', verdict: 'reject' });
  });

  it('reopening a finished task starts the rounds over', () => {
    const { engine, id } = submitted('peer');
    engine.reviewTask(peer, id, 'approve', 'ok');
    engine.reopenTask(HUMAN, id);
    expect(engine.getTask(id).review).toMatchObject({ rounds: 0, escalated: false });
  });
});

describe('review policy: self', () => {
  it('submit needs a self-review, checked before verification runs', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'x', reviewPolicy: 'self', verifyCmd: 'node -e "process.exit(1)"' });
    engine.claimTask(author, t.id);
    expect(code(() => engine.submitTask(author, t.id, { summary: 'done' }))).toBe('E_INVALID_INPUT');
    expect(code(() => engine.submitTask(author, t.id, { summary: 'done', selfReview: '  ' }))).toBe('E_INVALID_INPUT');
    expect(engine.getTask(t.id)).toMatchObject({ status: 'in_progress', evidence: null });
  });

  it('records the self-review but never decides: a human still approves', () => {
    const { engine, id } = submitted('self');
    const t = engine.getTask(id);
    expect(t).toMatchObject({ status: 'review' });
    expect(t.review.awaiting).toBe('human');
    expect(engine.reviews(id)[0]).toMatchObject({ kind: 'self', verdict: 'pass', reviewer: 'agent:opencode#1', comment: 'add works: tested' });
    expect(engine.reviewQueue(peer)).toEqual([]);
    expect(code(() => engine.reviewTask(author, id, 'approve', 'I reviewed myself'))).toBe('E_FORBIDDEN');
    expect(code(() => engine.reviewTask(peer, id, 'approve', 'looks good'))).toBe('E_FORBIDDEN');
    expect(engine.getTask(id).status).toBe('review');
    engine.reviewTask(HUMAN, id, 'approve', 'ok');
    expect(engine.getTask(id).status).toBe('done');
  });

  it('other policies do not ask for a self-review, and one given is ignored', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'x' });
    engine.claimTask(author, t.id);
    engine.submitTask(author, t.id, { summary: 'done', selfReview: 'unasked' });
    expect(engine.reviews(t.id)).toEqual([]);
  });
});

describe('history includes reviews', () => {
  it('lists every review of the task, oldest first', () => {
    const { engine, id, submit } = submitted('peer');
    engine.reviewTask(peer, id, 'reject', 'needs a test');
    submit();
    engine.reviewTask(other, id, 'approve', 'tests added');
    const h = engine.history(id);
    expect(h.reviews.map((r) => [r.reviewer, r.verdict, r.round])).toEqual([
      ['agent:claude', 'reject', 1],
      ['agent:codex', 'approve', 2],
    ]);
  });
});
