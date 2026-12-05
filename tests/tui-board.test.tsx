import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { agentActor, Engine, HUMAN } from '../src/core/index.js';
import { openDb } from '../src/db/open.js';
import { makePalette } from '../src/tui/palette.js';
import { mountBoard, type MountedBoard } from './helpers/board.js';
import { removeDir } from './helpers/fs.js';
import { FakeClock, makeEngine } from './helpers/make.js';

const ai = agentActor('opencode#1', 'opencode');
const other = agentActor('claude', 'claude');

const mounted: MountedBoard[] = [];
async function open(engine: Engine, o: Parameters<typeof mountBoard>[1] = {}): Promise<MountedBoard> {
  const b = await mountBoard(engine, o);
  mounted.push(b);
  return b;
}
afterEach(() => {
  while (mounted.length) mounted.pop()?.unmount();
});

/** A small project: a group with three steps, a loose task, and a proposal from an agent. */
function project(): { engine: Engine; ids: Record<'group' | 'schema' | 'api' | 'ui' | 'loose' | 'proposal', number> } {
  const { engine } = makeEngine();
  const group = engine.createTask(HUMAN, { title: 'Checkout' });
  const schema = engine.createTask(HUMAN, { title: 'Cart schema', parentId: group.id, files: ['db/**'] });
  const api = engine.createTask(HUMAN, { title: 'Cart API', parentId: group.id, files: ['src/api/**'], dependsOn: [schema.id], contract: { acceptance: ['add works', 'clear works'] } });
  const ui = engine.createTask(HUMAN, { title: 'Cart page', parentId: group.id, dependsOn: [api.id] });
  const loose = engine.createTask(HUMAN, { title: 'Fix login test' });
  const proposal = engine.createTask(other, { title: 'Add rate limiting' });
  return { engine, ids: { group: group.id, schema: schema.id, api: api.id, ui: ui.id, loose: loose.id, proposal: proposal.id } };
}

describe('the board screen', () => {
  it('draws the header, the tree, the detail, the agents and the activity', async () => {
    const { engine, ids } = project();
    engine.claimTask(ai, ids.schema);
    engine.addNote(ai, ids.schema, 'tables written');
    const b = await open(engine);
    const f = b.frame();
    expect(f).toContain('OpenTask');
    expect(f).toContain('demo');
    expect(f).toMatch(/0\/5 done/);
    expect(f).toContain('Tasks');
    expect(f).toContain('Checkout');
    expect(f).toContain('OT-3 Cart API');
    expect(f).toContain('opencode#1'); // in the tree, in Agents and in Activity
    expect(f).toContain('Agents');
    expect(f).toContain('Activity');
    expect(f).toContain('tables written');
    // The first row is selected and its details are open.
    expect(f).toMatch(/▌.*OT-1 Checkout/);
    expect(f).toContain('Groups 3 subtasks');
  });

  it('says what to do when there is nothing yet', async () => {
    const { engine } = makeEngine();
    const f = (await open(engine)).frame();
    expect(f).toContain('No tasks yet.');
    expect(f).toContain('Press n to create the first one');
    expect(f).toContain('No agent has taken work yet.');
    expect(f).toContain('Nothing has happened yet.');
  });

  it('moves the selection and shows that task in Detail', async () => {
    const { engine } = project();
    const b = await open(engine);
    await b.press('down', 'down');
    expect(b.frame()).toMatch(/▌.*OT-3 Cart API/);
    expect(b.frame()).toContain('Waiting for OT-2');
    await b.press('k');
    expect(b.frame()).toMatch(/▌.*OT-2 Cart schema/);
    await b.press('G');
    expect(b.frame()).toMatch(/▌.*OT-6 Add rate limiting/);
    await b.press('g');
    expect(b.frame()).toMatch(/▌.*OT-1 Checkout/);
  });

  it('folds and unfolds a group, and h goes up to the parent', async () => {
    const { engine } = project();
    const b = await open(engine);
    await b.press('h');
    expect(b.frame()).not.toContain('OT-2 Cart schema');
    expect(b.frame()).toContain('+3');
    await b.press('l');
    expect(b.frame()).toContain('OT-2 Cart schema');
    await b.press('down', 'h');
    expect(b.frame()).toMatch(/▌.*OT-1 Checkout/);
    await b.press('space');
    expect(b.frame()).not.toContain('OT-2 Cart schema');
    await b.press('enter');
    expect(b.frame()).toContain('OT-2 Cart schema');
  });

  it('switches panels with Tab and the number keys, and scrolls Detail', async () => {
    const { engine } = project();
    const b = await open(engine);
    await b.press('tab');
    expect(b.frame()).toMatch(/╭─ OT-1/);
    await b.press('3');
    await b.press('4');
    await b.press('esc');
    // Back on the task list: a movement key moves the selection again.
    await b.press('down');
    expect(b.frame()).toMatch(/▌.*OT-2 Cart schema/);
  });

  it('finds tasks by title, number or agent and clears with Esc', async () => {
    const { engine, ids } = project();
    engine.claimTask(ai, ids.schema);
    const b = await open(engine);
    await b.press('/');
    await b.type('login');
    expect(b.frame()).toContain('Fix login test');
    expect(b.frame()).not.toContain('OT-3 Cart API');
    expect(b.frame()).toContain('"login"');
    await b.press('enter');
    expect(b.frame()).toContain('"login"');
    await b.press('esc');
    expect(b.frame()).toContain('OT-3 Cart API');
    await b.press('/');
    await b.type('opencode');
    expect(b.frame()).toContain('OT-2 Cart schema');
    expect(b.frame()).not.toContain('OT-5 Fix login test');
    await b.press('esc');
    expect(b.frame()).toContain('OT-5 Fix login test');
  });

  it('cycles the filter and shows which one is on', async () => {
    const { engine } = project();
    const b = await open(engine);
    await b.press('f');
    expect(b.frame()).toMatch(/Tasks · all/);
    await b.press('f');
    expect(b.frame()).toMatch(/Tasks · ready/);
    expect(b.frame()).not.toContain('OT-4 Cart page');
    await b.press('f', 'f', 'f');
    expect(b.frame()).toMatch(/Tasks · blocked/);
    expect(b.frame()).toContain('Nothing matches.');
    await b.press('f');
    expect(b.frame()).not.toMatch(/Tasks · /);
  });

  it('opens and closes the help screen', async () => {
    const { engine } = project();
    const b = await open(engine);
    await b.press('?');
    expect(b.frame()).toContain('Keys');
    expect(b.frame()).toContain('approve an agent proposal');
    await b.press('esc');
    expect(b.frame()).not.toContain('approve an agent proposal');
    expect(b.frame()).toContain('Cart API');
  });

  it('adapts to a narrow terminal and refuses a tiny one', async () => {
    const { engine } = project();
    const narrow = await open(engine, { columns: 80, rows: 24 });
    expect(narrow.frame()).toContain('1 Tasks');
    expect(narrow.frame()).not.toContain('Activity ─');
    await narrow.press('down', 'down', 'enter');
    expect(narrow.frame()).toMatch(/2 Detail/);
    expect(narrow.frame()).toContain('Waiting for OT-2');
    await narrow.press('4');
    expect(narrow.frame()).toContain('created "Cart API"');

    const tiny = await open(engine, { columns: 40, rows: 10 });
    const msg = tiny.frame().replace(/\s+/g, ' ');
    expect(msg).toContain('at least 44 columns and 12 rows');
    expect(msg).toContain('40x10');
  });

  it('uses plain ASCII when asked', async () => {
    const { engine } = project();
    const b = await open(engine, { env: { NO_COLOR: '1', OPENTASK_ASCII: '1' } });
    const f = b.frame();
    for (const glyph of ['◆', '▌', '╭', '─', '├', '▾', '◇', '▰', '●']) expect(f).not.toContain(glyph);
    expect(f).toContain('OpenTask');
    expect(f).toMatch(/\+-+ Tasks/);
  });

  it('turns colors off with NO_COLOR and keeps hex colors otherwise', () => {
    expect(makePalette({ NO_COLOR: '1' }).color('accent')).toBeUndefined();
    expect(makePalette({ NO_COLOR: '1' }).enabled).toBe(false);
    expect(makePalette({}).color('accent')).toMatch(/^#[0-9a-f]{6}$/i);
    expect(makePalette({}).color('agent:opencode#1')).toMatch(/^#[0-9a-f]{6}$/i);
  });
});

describe('human actions on the board', () => {
  it('approves an agent proposal with a, so agents may take it', async () => {
    const { engine, ids } = project();
    expect(engine.getTask(ids.proposal).status).toBe('draft');
    const b = await open(engine);
    await b.press('G');
    expect(b.frame()).toContain('Proposed by claude');
    expect(b.frame()).toContain('Press a to approve');
    await b.press('a');
    expect(engine.getTask(ids.proposal).status).toBe('todo');
    expect(b.frame()).toContain(`Approved OT-${ids.proposal}`);
    expect(engine.readyTasks().some((t) => t.id === ids.proposal)).toBe(true);
  });

  it('reviews submitted work: shows what the agent says and approves with a', async () => {
    const { engine, ids } = project();
    engine.claimTask(ai, ids.schema);
    engine.submitTask(ai, ids.schema, { summary: 'tables and migration, rollback tested' });
    const b = await open(engine);
    await b.press('down');
    expect(b.frame()).toContain('Submitted for your review');
    await b.press('r');
    expect(b.frame()).toContain('Review OT-2');
    expect(b.frame()).toContain('tables and migration, rollback tested');
    expect(b.frame()).toContain('approve and mark done');
    await b.press('a');
    expect(engine.getTask(ids.schema).status).toBe('done');
    expect(b.frame()).toContain('Approved OT-2');
  });

  it('sends work back with a comment', async () => {
    const { engine, ids } = project();
    engine.claimTask(ai, ids.schema);
    engine.submitTask(ai, ids.schema, { summary: 'done' });
    const b = await open(engine);
    await b.press('down', 'r', 'x');
    expect(b.frame()).toContain('Send OT-2 back');
    await b.type('the migration has no rollback');
    await b.press('enter');
    const t = engine.getTask(ids.schema);
    expect(t.status).toBe('todo');
    expect(engine.events({ taskId: ids.schema, limit: 5 }).some((e) => JSON.stringify(e.payload).includes('no rollback'))).toBe(true);
  });

  it('explains instead of failing when a key does not apply', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('down', 'r');
    expect(b.frame()).toContain('OT-2 has not been submitted for review');
    await b.press('u');
    expect(b.frame()).toContain('OT-2 is not blocked');
    await b.press('x');
    expect(b.frame()).toContain('OT-2 is not held by an agent');
    expect(engine.getTask(ids.schema).status).toBe('todo');
  });

  it('creates a task from the form, and keeps the form open with a reason when it is not valid', async () => {
    const { engine } = project();
    const b = await open(engine);
    await b.press('n');
    expect(b.frame()).toContain('New task');
    await b.press('ctrl-s');
    expect(b.frame()).toContain('A task needs a title.');
    expect(engine.listTasks().length).toBe(6);
    await b.type('Add coupon codes');
    await b.press('tab');
    await b.type('Let shoppers enter a code');
    await b.press('tab');
    await b.type('src/api/coupons/**, tests/coupons/**');
    await b.press('tab');
    await b.type('pnpm test coupons');
    await b.press('tab');
    await b.type('a valid code lowers the total; an unknown code is refused');
    await b.press('tab');
    await b.press('1');
    await b.press('ctrl-s');
    const created = engine.listTasks().find((t) => t.title === 'Add coupon codes');
    expect(created).toBeDefined();
    expect(created).toMatchObject({ priority: 1, verifyCmd: 'pnpm test coupons', description: 'Let shoppers enter a code', status: 'todo' });
    expect(created?.contract.scope.files).toEqual(['src/api/coupons/**', 'tests/coupons/**']);
    expect(created?.contract.acceptance).toHaveLength(2);
    // The new task is selected and shown.
    expect(b.frame()).toMatch(/▌.*Add coupon codes/);
    expect(b.frame()).toContain('Created OT-7');
  });

  it('creates a subtask under the selected group with N', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('N');
    expect(b.frame()).toContain(`New subtask of OT-${ids.group}`);
    await b.type('Wire up emails');
    await b.press('ctrl-s');
    expect(engine.listTasks().find((t) => t.title === 'Wire up emails')?.parentId).toBe(ids.group);
  });

  it('edits a task and leaves it alone when nothing changed', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('down', 'e');
    expect(b.frame()).toContain(`Edit OT-${ids.schema}`);
    await b.press('ctrl-s');
    expect(b.frame()).toContain('Nothing changed');
    await b.press('e');
    await b.press('ctrl-u');
    await b.type('Cart tables');
    await b.press('ctrl-s');
    expect(engine.getTask(ids.schema).title).toBe('Cart tables');
    expect(engine.getTask(ids.schema).contract.scope.files).toEqual(['db/**']);
  });

  it('pauses with a reason and unblocks', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('down', 'p');
    expect(b.frame()).toContain(`Pause OT-${ids.schema}`);
    await b.press('enter');
    expect(b.frame()).toContain('This cannot be empty.');
    await b.type('waiting for staging credentials');
    await b.press('enter');
    expect(engine.getTask(ids.schema)).toMatchObject({ status: 'blocked', blockedReason: 'waiting for staging credentials' });
    expect(b.frame()).toContain('blocked');
    await b.press('u');
    expect(engine.getTask(ids.schema).status).toBe('todo');
  });

  it('asks before cancelling a group, and cancels it with its subtasks', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('c');
    expect(b.frame()).toContain('and its 3 subtasks');
    await b.press('n');
    expect(engine.getTask(ids.group).status).not.toBe('cancelled');
    await b.press('c', 'y');
    expect(engine.getTask(ids.group).status).toBe('cancelled');
    expect(engine.getTask(ids.api).status).toBe('cancelled');
    expect(b.frame()).toContain(`Cancelled OT-${ids.group}`);
    await b.press('f');
    await b.press('o');
    expect(engine.getTask(ids.group).status).not.toBe('cancelled');
  });

  it('takes a task back from the agent that holds it', async () => {
    const { engine, ids } = project();
    engine.claimTask(ai, ids.schema);
    const b = await open(engine);
    await b.press('down');
    expect(b.frame()).toContain('opencode#1 is working on it');
    await b.press('x');
    expect(b.frame()).toContain('Their unfinished work stays in their worktree');
    await b.press('y');
    expect(engine.getTask(ids.schema)).toMatchObject({ status: 'todo', claim: null });
  });

  it('makes a task wait for another, and explains a cycle instead of crashing', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('G', 'up'); // OT-5 Fix login test
    await b.press('d');
    await b.type('OT-2');
    await b.press('enter');
    expect(engine.getTask(ids.loose).dependsOn).toEqual([ids.schema]);
    // OT-2 now cannot wait for OT-5: that would be a loop.
    await b.press('g', 'down', 'd');
    await b.type(String(ids.loose));
    await b.press('enter');
    expect(b.frame()).toMatch(/already depends on task/);
    expect(engine.getTask(ids.schema).dependsOn).toEqual([]);
    await b.press('esc');
    await b.press('G', 'up', 'D');
    await b.press('enter');
    expect(engine.getTask(ids.loose).dependsOn).toEqual([]);
  });

  it('reserves a task for one agent', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('down', '@');
    await b.type('claude');
    await b.press('enter');
    expect(engine.getTask(ids.schema).assigneeHint).toBe('claude');
    expect(b.frame()).toContain('→ claude');
  });

  it('returns expired leases to the queue with R', async () => {
    const clock = new FakeClock();
    const engine = new Engine(openDb(':memory:'), { clock, defaultLeaseSec: 60 });
    const t = engine.createTask(HUMAN, { title: 'Slow task' });
    engine.claimTask(ai, t.id);
    clock.advance(600);
    const b = await open(engine);
    expect(b.frame()).toContain('lease expired');
    expect(b.frame()).toContain('1 stale');
    await b.press('R');
    expect(engine.getTask(t.id)).toMatchObject({ status: 'todo', claim: null });
    expect(b.frame()).toContain('Returned 1 task to the queue');
  });

  it('jumps from an agent or an event to its task', async () => {
    const { engine, ids } = project();
    engine.claimTask(ai, ids.schema);
    const b = await open(engine);
    await b.press('G', '3', 'enter');
    expect(b.frame()).toMatch(/▌.*OT-2 Cart schema/);
    await b.press('G', '4', 'enter');
    expect(b.frame()).toMatch(/▌.*OT-/);
  });

  it('never lets the board act as an agent: everything it does is a human action', async () => {
    const { engine, ids } = project();
    const b = await open(engine);
    await b.press('G', 'a');
    const events = engine.events({ taskId: ids.proposal, limit: 5 });
    expect(events[0]?.actor).toBe('human');
  });
});

describe('review policy on the board', () => {
  function peerTask() {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'Cart API', reviewPolicy: 'peer', contract: { acceptance: ['add works'] } });
    engine.claimTask(ai, t.id);
    engine.submitTask(ai, t.id, { summary: 'done' });
    return { engine, id: t.id };
  }

  it('says that another agent is expected to review, and that the human may decide too', async () => {
    const { engine } = peerTask();
    const b = await open(engine);
    const f = b.frame().replace(/\s+/g, ' ');
    expect(f).toContain('Waiting for another agent to review it (round 1 of 4)');
    expect(f).toContain('You can decide too');
    expect(f).toMatch(/review another agent/);
  });

  it('shows the peer notes in the review dialog, and says when it was escalated to you', async () => {
    const { engine, id } = peerTask();
    engine.reviewTask(other, id, 'reject', 'no test for clearing the cart');
    for (let i = 0; i < 3; i++) {
      engine.claimTask(ai, id);
      engine.submitTask(ai, id, { summary: 'again' });
      if (i < 2) engine.reviewTask(other, id, 'reject', `round ${i + 2} problem`);
    }
    const b = await open(engine);
    expect(b.frame().replace(/\s+/g, ' ')).toContain('Escalated to you');
    await b.press('r');
    const f = b.frame().replace(/\s+/g, ' ');
    expect(f).toContain('Review OT-1');
    expect(f).toContain('claude');
    expect(f).toContain('sent back: round 3 problem');
  });

  it('chooses the review policy in the form', async () => {
    const { engine } = makeEngine();
    const b = await open(engine);
    await b.press('n');
    await b.type('Add coupons');
    for (let i = 0; i < 6; i++) await b.press('tab');
    expect(b.frame()).toContain('Review');
    await b.press('ctrl-u');
    await b.type('robot');
    await b.press('ctrl-s');
    expect(b.frame()).toContain('Review is human, peer or self.');
    expect(engine.listTasks()).toHaveLength(0);
    await b.press('ctrl-u');
    await b.type('PEER');
    await b.press('ctrl-s');
    expect(engine.listTasks()[0]?.review.policy).toBe('peer');
  });

  it('a new subtask starts with the parent policy', async () => {
    const { engine } = makeEngine();
    engine.createTask(HUMAN, { title: 'Group', reviewPolicy: 'self' });
    const b = await open(engine);
    await b.press('N');
    await b.type('Child');
    await b.press('ctrl-s');
    expect(engine.listTasks().find((t) => t.title === 'Child')?.review.policy).toBe('self');
  });
});

describe('live updates', () => {
  it('picks up changes another process makes to the same database', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'ot-board-'));
    const file = path.join(dir, 'opentask.db');
    const clock = new FakeClock();
    const mineDb = openDb(file);
    const theirsDb = openDb(file);
    const mine = new Engine(mineDb, { clock });
    const theirs = new Engine(theirsDb, { clock });
    let b: MountedBoard | undefined;
    try {
      mine.createTask(HUMAN, { title: 'Shared task' });
      b = await open(mine, { live: true });
      expect(b.frame()).toContain('0 agents');
      const t = mine.listTasks()[0];
      theirs.claimTask(ai, t?.id ?? 0);
      theirs.addNote(ai, t?.id ?? 0, 'halfway there');
      await new Promise((r) => setTimeout(r, 1300));
      expect(b.frame()).toContain('1 agent');
      expect(b.frame()).toContain('halfway there');
    } finally {
      // Windows keeps a lock on an open SQLite file, so stop the board and
      // close both connections before removing the directory.
      b?.unmount();
      mineDb.close();
      theirsDb.close();
      removeDir(dir);
    }
  });
});
