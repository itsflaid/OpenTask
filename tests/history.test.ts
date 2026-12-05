import { describe, expect, it } from 'vitest';
import { HUMAN, agentActor } from '../src/core/index.js';
import { renderEvents, renderHistory, makeStyle } from '../src/cli/format.js';
import { parseWhen } from '../src/cli/when.js';
import { makeEngine } from './helpers/make.js';

const oc1 = agentActor('opencode#1', 'opencode');
const oc2 = agentActor('opencode#2', 'opencode');

function story() {
  const { engine, clock } = makeEngine();
  const group = engine.createTask(HUMAN, { title: 'Checkout' });
  const a = engine.createTask(HUMAN, { title: 'Cart API', parentId: group.id });
  const b = engine.createTask(HUMAN, { title: 'Cart page', parentId: group.id });
  clock.advance(60);
  engine.claimTask(oc1, a.id);
  clock.advance(600);
  engine.addNote(oc1, a.id, 'tables written');
  clock.advance(600);
  engine.releaseTask(oc1, a.id, { reason: 'out of context' });
  clock.advance(30);
  engine.claimTask(oc2, a.id);
  clock.advance(300);
  engine.submitTask(oc2, a.id, { summary: 'done', verify: false });
  clock.advance(10);
  engine.reviewTask(HUMAN, a.id, 'approve', 'looks good');
  engine.claimTask(oc1, b.id);
  return { engine, clock, group, a, b };
}

describe('event filters', () => {
  it('filters by agent, and also finds system events that name the agent', () => {
    const { engine, clock, a } = story();
    clock.advance(10_000);
    engine.reapExpired(); // oc1's claim on b expired: the event is written by the system
    const mine = engine.events({ actor: 'opencode#1', limit: 100 });
    expect(mine.length).toBeGreaterThan(0);
    expect(mine.every((e) => e.actor === 'agent:opencode#1' || e.payload.agent === 'opencode#1')).toBe(true);
    expect(mine.some((e) => e.type === 'claim.expired')).toBe(true);
    expect(engine.events({ actor: 'opencode#2', limit: 100 }).every((e) => e.actor === 'agent:opencode#2')).toBe(true);
    expect(engine.events({ actor: 'human', limit: 100 }).some((e) => e.type === 'task.reviewed' && e.taskId === a.id)).toBe(true);
    expect(engine.events({ actor: 'nobody', limit: 100 })).toEqual([]);
  });

  it('filters by type prefix and by time', () => {
    const { engine, clock } = story();
    expect(engine.events({ type: 'task.reviewed', limit: 100 })).toHaveLength(1);
    expect(engine.events({ type: 'claim.', limit: 100 }).every((e) => e.type.startsWith('claim.'))).toBe(true);
    const cut = clock.now() - 100;
    const recent = engine.events({ since: cut, limit: 100 });
    expect(recent.length).toBeGreaterThan(0);
    expect(recent.every((e) => e.ts >= cut)).toBe(true);
    expect(engine.events({ until: cut - 1, limit: 100 }).every((e) => e.ts < cut)).toBe(true);
    expect(engine.events({ since: clock.now() + 1, limit: 100 })).toEqual([]);
  });

  it('combines filters and keeps the order options', () => {
    const { engine, a } = story();
    const e = engine.events({ taskId: a.id, actor: 'opencode#1', type: 'task.note', limit: 10 });
    expect(e).toHaveLength(1);
    const asc = engine.events({ taskId: a.id, oldestFirst: true, limit: 100 });
    expect(asc[0]?.type).toBe('task.created');
    expect(engine.events({ taskIds: [], limit: 10 })).toEqual([]);
  });

  it('a type containing SQL wildcards matches literally', () => {
    const { engine } = story();
    expect(engine.events({ type: '%', limit: 10 })).toEqual([]);
    expect(engine.events({ type: "task.' OR 1=1 --", limit: 10 })).toEqual([]);
  });
});

describe('task history', () => {
  it('lists every claim with who, how long and why it ended, oldest first', () => {
    const { engine, a } = story();
    const h = engine.history(a.id);
    expect(h.claims.map((c) => [c.agentId, c.epoch, c.reason, c.heldSec])).toEqual([
      ['opencode#1', 1, 'released', 1200],
      ['opencode#2', 2, 'submitted', 300],
    ]);
    expect(h.events[0]?.type).toBe('task.created');
    expect(h.events.map((e) => e.type)).toContain('task.reviewed');
    expect(h.events.every((e) => e.taskId === a.id)).toBe(true);
    expect(h.covers).toEqual([a.id]);
  });

  it('counts an active claim up to now and shows no end', () => {
    const { engine, clock, b } = story();
    clock.advance(120);
    const c = engine.history(b.id).claims[0];
    expect(c).toMatchObject({ agentId: 'opencode#1', releasedAt: null, reason: null, heldSec: 120 });
  });

  it('includes subtasks with tree', () => {
    const { engine, group, a, b } = story();
    const h = engine.history(group.id, { tree: true });
    expect(new Set(h.covers)).toEqual(new Set([group.id, a.id, b.id]));
    expect(h.events.some((e) => e.taskId === b.id)).toBe(true);
    expect(engine.history(group.id).events.every((e) => e.taskId === group.id)).toBe(true);
  });

  it('refuses a task that does not exist', () => {
    const { engine } = makeEngine();
    expect(() => engine.history(99)).toThrowError(/does not exist/);
  });

  it('renders held-by and timeline, with dates only when needed', () => {
    const { engine, clock, a } = story();
    const st = makeStyle({ NO_COLOR: '1' });
    const text = renderHistory(engine.history(a.id), clock.now(), st);
    expect(text).toContain('OT-2  Cart API');
    expect(text).toContain('Held by');
    expect(text).toContain('opencode#1  epoch 1');
    expect(text).toContain('Timeline');
    expect(text).toContain('approved: looks good');
    const day = renderEvents(engine.events({ limit: 100, oldestFirst: true }), st);
    expect(day).not.toMatch(/\d\d-\d\d \d\d:\d\d/);
    clock.advance(3 * 86_400);
    engine.reopenTask(HUMAN, a.id);
    const multi = renderEvents(engine.events({ limit: 100, oldestFirst: true }), st);
    expect(multi).toMatch(/\d\d-\d\d \d\d:\d\d/);
  });
});

describe('parseWhen', () => {
  const now = Math.floor(new Date(2026, 11, 4, 17, 30, 0).getTime() / 1000);
  it('reads "ago" durations', () => {
    expect(parseWhen('90s', now)).toBe(now - 90);
    expect(parseWhen('30m', now)).toBe(now - 1800);
    expect(parseWhen('2h', now)).toBe(now - 7200);
    expect(parseWhen('3d', now)).toBe(now - 3 * 86_400);
    expect(parseWhen('1W', now)).toBe(now - 604_800);
  });
  it('reads today, yesterday and dates in local time', () => {
    expect(parseWhen('today', now)).toBe(Math.floor(new Date(2026, 11, 4).getTime() / 1000));
    expect(parseWhen('yesterday', now)).toBe(Math.floor(new Date(2026, 11, 3).getTime() / 1000));
    expect(parseWhen('2026-12-01', now)).toBe(Math.floor(new Date(2026, 11, 1).getTime() / 1000));
    expect(parseWhen('2026-12-01 08:15', now)).toBe(Math.floor(new Date(2026, 11, 1, 8, 15).getTime() / 1000));
    expect(parseWhen('2026-12-01T08:15:30', now)).toBe(Math.floor(new Date(2026, 11, 1, 8, 15, 30).getTime() / 1000));
  });
  it('rejects things that are not a time', () => {
    for (const bad of ['', 'soon', '2h ago', '2026-13-01', '2026-02-31', '10']) {
      expect(() => parseWhen(bad, now), bad).toThrowError(/is not a time/);
    }
  });
});
