import { describe, expect, it } from 'vitest';
import { agentActor, HUMAN, type Engine, type TaskView } from '../src/core/index.js';
import {
  agentRows,
  availability,
  buildRows,
  computeLayout,
  fitHints,
  hintsFor,
  moveSelection,
  nextFilter,
  scrollTo,
  settleSelection,
  type Filter,
} from '../src/tui/model.js';
import { makeEngine } from './helpers/make.js';

const opts = (over: Partial<Parameters<typeof buildRows>[1]> = {}): Parameters<typeof buildRows>[1] => ({
  collapsed: new Set<number>(),
  filter: 'open' as Filter,
  query: '',
  branch: '|- ',
  last: '`- ',
  pipe: '|',
  ...over,
});

/** A parent with three children (one done), a top-level leaf, a cancelled task and a finished top-level task. */
function board(): { engine: Engine; ids: Record<string, number> } {
  const { engine } = makeEngine();
  const ai = agentActor('opencode#1', 'opencode');
  const parent = engine.createTask(HUMAN, { title: 'Checkout' });
  const a = engine.createTask(HUMAN, { title: 'Schema', parentId: parent.id });
  const b = engine.createTask(HUMAN, { title: 'API', parentId: parent.id, dependsOn: [a.id] });
  const c = engine.createTask(HUMAN, { title: 'UI', parentId: parent.id, dependsOn: [b.id] });
  const solo = engine.createTask(HUMAN, { title: 'Fix login' });
  const gone = engine.createTask(HUMAN, { title: 'Old idea' });
  engine.cancelTask(HUMAN, gone.id);
  const finished = engine.createTask(HUMAN, { title: 'Shipped earlier' });
  engine.claimTask(ai, finished.id);
  engine.submitTask(ai, finished.id);
  engine.reviewTask(HUMAN, finished.id, 'approve');
  engine.claimTask(ai, a.id);
  engine.submitTask(ai, a.id);
  engine.reviewTask(HUMAN, a.id, 'approve');
  return { engine, ids: { parent: parent.id, a: a.id, b: b.id, c: c.id, solo: solo.id, gone: gone.id, finished: finished.id } };
}

const titles = (rows: ReturnType<typeof buildRows>): string[] => rows.map((r) => r.task.title);

describe('task tree rows', () => {
  it('shows the tree in order with branch drawing and hides cancelled and finished top-level work', () => {
    const { engine } = board();
    const rows = buildRows(engine.listTasks(), opts());
    expect(titles(rows)).toEqual(['Checkout', 'Schema', 'API', 'UI', 'Fix login']);
    expect(rows.map((r) => r.prefix)).toEqual(['', '  |- ', '  |- ', '  `- ', '']);
    expect(rows[0]?.foldable).toBe(true);
    expect(rows[4]?.foldable).toBe(false);
  });

  it('"all" shows everything, including cancelled and finished work', () => {
    const { engine } = board();
    expect(titles(buildRows(engine.listTasks(), opts({ filter: 'all' })))).toEqual([
      'Checkout', 'Schema', 'API', 'UI', 'Fix login', 'Old idea', 'Shipped earlier',
    ]);
  });

  it('folding hides the children and counts them', () => {
    const { engine, ids } = board();
    const rows = buildRows(engine.listTasks(), opts({ collapsed: new Set([ids.parent as number]) }));
    expect(titles(rows)).toEqual(['Checkout', 'Fix login']);
    expect(rows[0]).toMatchObject({ folded: true, hidden: 3 });
  });

  it('a filter keeps the parents of what it shows and ignores folding', () => {
    const { engine, ids } = board();
    const rows = buildRows(engine.listTasks(), opts({ filter: 'ready', collapsed: new Set([ids.parent as number]) }));
    // Schema is done, API is ready (its dependency is done), UI waits.
    expect(titles(rows)).toEqual(['Checkout', 'API', 'Fix login']);
  });

  it('search matches titles, OT numbers and agents, and every word must match', () => {
    const { engine, ids } = board();
    const tasks = engine.listTasks();
    expect(titles(buildRows(tasks, opts({ query: 'login' })))).toEqual(['Fix login']);
    expect(titles(buildRows(tasks, opts({ query: `ot-${ids.c}` })))).toEqual(['Checkout', 'UI']);
    expect(titles(buildRows(tasks, opts({ query: 'fix nothing' })))).toEqual([]);
  });

  it('running, review and blocked filters look at leaf tasks only', () => {
    const { engine, ids } = board();
    const ai = agentActor('opencode#1', 'opencode');
    engine.claimTask(ai, ids.b as number);
    expect(titles(buildRows(engine.listTasks(), opts({ filter: 'running' })))).toEqual(['Checkout', 'API']);
    engine.submitTask(ai, ids.b as number);
    expect(titles(buildRows(engine.listTasks(), opts({ filter: 'review' })))).toEqual(['Checkout', 'API']);
    expect(buildRows(engine.listTasks(), opts({ filter: 'blocked' }))).toEqual([]);
  });

  it('cycles through every filter and comes back', () => {
    const seen: Filter[] = [];
    let f: Filter = 'open';
    do {
      seen.push(f);
      f = nextFilter(f);
    } while (f !== 'open');
    expect(seen).toEqual(['open', 'all', 'ready', 'running', 'review', 'blocked']);
  });
});

describe('selection and scrolling', () => {
  it('moves within bounds and survives rows disappearing', () => {
    const { engine, ids } = board();
    const rows = buildRows(engine.listTasks(), opts());
    expect(moveSelection(rows, null, 1)).toBe(rows[1]?.task.id);
    expect(moveSelection(rows, ids.solo as number, 1)).toBe(ids.solo);
    expect(moveSelection(rows, ids.parent as number, -1)).toBe(ids.parent);
    expect(moveSelection([], null, 1)).toBeNull();
    expect(settleSelection(rows, ids.b as number, 0)).toBe(ids.b);
    // The selected task vanished: land on the row now at the same position.
    const folded = buildRows(engine.listTasks(), opts({ collapsed: new Set([ids.parent as number]) }));
    expect(settleSelection(folded, ids.c as number, 3)).toBe(ids.solo);
    expect(settleSelection([], ids.c as number, 3)).toBeNull();
  });

  it('keeps the selected row inside the window', () => {
    expect(scrollTo(0, 3, 10, 5)).toBe(0);
    expect(scrollTo(0, 12, 10, 30)).toBe(3);
    expect(scrollTo(8, 2, 10, 30)).toBe(2);
    expect(scrollTo(8, 9, 10, 12)).toBe(2);
    expect(scrollTo(5, 0, 0, 30)).toBe(0);
  });
});

describe('what a human may do, by status', () => {
  it('offers only moves the state machine allows', () => {
    const { engine, ids } = board();
    const ai = agentActor('opencode#1', 'opencode');
    const get = (id: number): TaskView => engine.getTask(id);
    const proposal = engine.createTask(ai, { title: 'Proposal' });

    expect(availability(null).edit).toBe(false);
    expect(availability(get(proposal.id))).toMatchObject({ approve: true, edit: true, cancel: true, review: false, release: false });
    expect(availability(get(ids.b as number))).toMatchObject({ approve: false, pause: true, cancel: true, dep: true, release: false });

    engine.claimTask(ai, ids.b as number);
    expect(availability(get(ids.b as number))).toMatchObject({ release: true, pause: true, sub: false, dep: false });

    engine.submitTask(ai, ids.b as number);
    expect(availability(get(ids.b as number))).toMatchObject({ review: true, cancel: true, pause: false });

    expect(availability(get(ids.a as number))).toMatchObject({ reopen: true, edit: false, cancel: false });
    expect(availability(get(ids.gone as number))).toMatchObject({ reopen: true, edit: false });
  });
});

describe('footer hints', () => {
  it('leads with what fits the selected task and always keeps help and quit', () => {
    const { engine, ids } = board();
    const ai = agentActor('opencode#1', 'opencode');
    engine.claimTask(ai, ids.b as number);
    engine.submitTask(ai, ids.b as number);
    const h = hintsFor(engine.getTask(ids.b as number), { wide: true, stale: 0, arrows: 'ud' });
    expect(h.main[0]).toEqual({ key: 'r', label: 'review' });
    expect(h.tail.map((x) => x.key)).toEqual(['?', 'q']);

    const none = hintsFor(null, { wide: true, stale: 2, arrows: 'ud' });
    expect(none.main.map((x) => x.key)).toContain('R');
    expect(none.main.map((x) => x.key)).not.toContain('a');
  });

  it('drops the least important hints first when the terminal is narrow', () => {
    const h = hintsFor(null, { wide: false, stale: 0, arrows: 'ud' });
    const wide = fitHints(h, 200).map((x) => x.key);
    const tight = fitHints(h, 30).map((x) => x.key);
    expect(wide.length).toBeGreaterThan(tight.length);
    expect(tight.slice(-2)).toEqual(['?', 'q']);
  });
});

describe('agents panel', () => {
  it('lists working agents first, then idle ones seen today, and counts the older ones', () => {
    const { engine, clock } = makeEngine();
    const a = agentActor('opencode#1', 'opencode');
    const b = agentActor('claude', 'claude');
    const c = agentActor('gone', 'agent');
    const t1 = engine.createTask(HUMAN, { title: 'One' });
    const t2 = engine.createTask(HUMAN, { title: 'Two' });
    const t3 = engine.createTask(HUMAN, { title: 'Three' });
    engine.claimTask(c, t3.id);
    engine.submitTask(c, t3.id);
    clock.advance(3 * 24 * 3600);
    engine.claimTask(a, t1.id);
    engine.claimTask(b, t2.id);
    engine.submitTask(b, t2.id);
    const out = agentRows(engine.agents(), engine.listTasks(), clock.now());
    expect(out.rows.map((r) => [r.agent.id, r.state])).toEqual([['opencode#1', 'working'], ['claude', 'idle']]);
    expect(out.older).toBe(1);
  });

  it('marks an agent whose lease ran out', () => {
    const { engine, clock } = makeEngine();
    const a = agentActor('opencode#1', 'opencode');
    const t = engine.createTask(HUMAN, { title: 'One' });
    engine.claimTask(a, t.id, { leaseSec: 60 });
    clock.advance(120);
    expect(agentRows(engine.agents(), engine.listTasks(), clock.now()).rows[0]?.state).toBe('stale');
  });
});

describe('layout', () => {
  it('chooses wide, narrow or tiny from the terminal size', () => {
    expect(computeLayout(140, 40, 0, 2).mode).toBe('wide');
    expect(computeLayout(100, 40, 0, 2).mode).toBe('wide');
    expect(computeLayout(99, 40, 0, 2).mode).toBe('narrow');
    expect(computeLayout(43, 40, 0, 2).mode).toBe('tiny');
    expect(computeLayout(120, 11, 0, 2).mode).toBe('tiny');
  });

  it('never uses more rows than the terminal has, and every panel is tall enough to draw', () => {
    for (const [columns, rows, dialog] of [[120, 34, 0], [120, 24, 9], [100, 14, 4], [60, 20, 0]] as const) {
      const L = computeLayout(columns, rows, dialog, 3);
      expect(L.rows).toBe(rows - 1);
      expect(L.leftW + L.rightW).toBe(columns);
      for (const h of [L.tasksH, L.agentsH, L.detailH, L.activityH, L.singleH]) expect(h).toBeGreaterThanOrEqual(3);
      expect(L.tasksH + L.agentsH).toBeLessThanOrEqual(Math.max(L.mainH, 6));
    }
  });
});
