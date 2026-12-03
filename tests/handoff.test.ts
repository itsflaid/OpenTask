import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Engine, HUMAN, agentActor } from '../src/core/index.js';
import { openDb } from '../src/db/open.js';
import { exportPlan, parsePlan } from '../src/cli/markdown.js';
import { makeDir, removeDir } from './helpers/fs.js';
import { makeEngine } from './helpers/make.js';
import { TSX_LOADER } from './helpers/tsx.js';

const oc1 = agentActor('opencode#1', 'opencode');
const oc2 = agentActor('opencode#2', 'opencode');
const cli = path.resolve('src/cli/index.ts');

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? 'THROWN_NON_ERROR';
  }
  return 'NO_ERROR';
}

describe('structured handoff', () => {
  it('records what the holder writes and keeps fields on a second write', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'ship it', files: ['src/**'] });
    engine.claimTask(oc1, t.id);

    const first = engine.setHandoff(oc1, t.id, {
      done: 'schema written',
      remaining: 'wire the CLI',
      decisions: ['used a snapshot instead of a diff table', '  '],
      watchOut: 'the migration is not backward compatible',
      files: ['src/db/migrations.ts'],
      verify: 'pnpm test migrations',
      branch: 'ot-1',
    });
    expect(first.agentId).toBe('opencode#1');
    expect(first.done).toBe('schema written');
    expect(first.decisions).toEqual(['used a snapshot instead of a diff table']);
    expect(first.files).toEqual(['src/db/migrations.ts']);

    const refined = engine.setHandoff(oc1, t.id, { remaining: 'wire the CLI and the MCP tool' });
    expect(refined.done).toBe('schema written');
    expect(refined.remaining).toBe('wire the CLI and the MCP tool');
    expect(refined.branch).toBe('ot-1');
    expect(engine.getTask(t.id).handoff?.remaining).toBe('wire the CLI and the MCP tool');
  });

  it('shows the last handoff to the next agent when it claims', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'ship it', files: ['src/**'] });
    engine.claimTask(oc1, t.id);
    engine.setHandoff(oc1, t.id, { done: 'half', remaining: 'the other half', verify: 'pnpm test' });
    engine.releaseTask(oc1, t.id, { reason: 'stopping for the night' });

    const next = engine.claimTask(oc2, t.id);
    expect(next.handoff?.agentId).toBe('opencode#1');
    expect(next.handoff?.done).toBe('half');
    expect(next.previous?.agentId).toBe('opencode#1');
  });

  it('refuses a handoff from an agent that does not hold the claim', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'ship it' });
    engine.claimTask(oc1, t.id);
    expect(code(() => engine.setHandoff(oc2, t.id, { done: 'not mine' }))).toBe('E_FORBIDDEN');
    expect(engine.getTask(t.id).handoff).toBeNull();
  });

  it('refuses a handoff when there is no active claim, and an empty handoff', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'ship it' });
    expect(code(() => engine.setHandoff(oc1, t.id, { done: 'nothing' }))).toBe('E_INVALID_TRANSITION');

    engine.claimTask(oc1, t.id);
    expect(code(() => engine.setHandoff(oc1, t.id, {}))).toBe('E_INVALID_INPUT');
  });
});

describe('contract snapshot and diff', () => {
  it('tells the next agent what changed since the previous release', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, {
      title: 'ship it',
      files: ['src/**'],
      contract: { objective: 'old plan', acceptance: ['tests pass'] },
    });
    engine.claimTask(oc1, t.id);
    engine.releaseTask(oc1, t.id);

    engine.updateTask(HUMAN, t.id, {
      files: ['src/**', 'docs/**'],
      contract: { objective: 'new plan', acceptance: ['tests pass'] },
    });

    const next = engine.claimTask(oc2, t.id);
    const fields = next.contractDiff.map((c) => c.field);
    expect(fields).toContain('objective');
    expect(fields).toContain('files');
    expect(next.contractDiff.find((c) => c.field === 'objective')?.detail).toContain('old plan');
    expect(next.contractDiff.find((c) => c.field === 'files')?.detail).toBe('+ docs/**');
  });

  it('has no diff on the first claim or when the contract did not change', () => {
    const { engine } = makeEngine();
    const first = engine.createTask(HUMAN, { title: 'one' });
    expect(engine.claimTask(oc1, first.id).contractDiff).toEqual([]);
    engine.releaseTask(oc1, first.id);

    const second = engine.claimTask(oc2, first.id);
    expect(second.contractDiff).toEqual([]);
  });
});

describe('re-parenting', () => {
  it('moves a task under a new parent and back to the top level', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a' });
    const b = engine.createTask(HUMAN, { title: 'b' });
    expect(engine.updateTask(HUMAN, b.id, { parentId: a.id }).parentId).toBe(a.id);
    expect(engine.updateTask(HUMAN, b.id, { parentId: null }).parentId).toBeNull();
  });

  it('refuses a parent that would create a cycle, and a task as its own parent', () => {
    const { engine } = makeEngine();
    const a = engine.createTask(HUMAN, { title: 'a' });
    const b = engine.createTask(HUMAN, { title: 'b', parentId: a.id });
    const c = engine.createTask(HUMAN, { title: 'c', parentId: b.id });
    expect(code(() => engine.updateTask(HUMAN, a.id, { parentId: c.id }))).toBe('E_CYCLE');
    expect(code(() => engine.updateTask(HUMAN, b.id, { parentId: b.id }))).toBe('E_INVALID_INPUT');
    expect(engine.getTask(a.id).parentId).toBeNull();
  });
});

describe('markdown export and import', () => {
  let root: string;
  let sourceDb: string;
  let targetDb: string;
  let sourceHandle: ReturnType<typeof openDb>;

  function ot(db: string, args: string[], cwd = root): { code: number; out: string; err: string; json: unknown } {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) clean[k] = v;
    delete clean.OPENTASK_AGENT;
    const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, ...args], {
      cwd,
      encoding: 'utf8',
      env: { ...clean, OPENTASK_DB: db, NO_COLOR: '1', OPENTASK_ALLOW_NONINTERACTIVE: '1' },
    });
    let json: unknown = null;
    try {
      json = JSON.parse((r.stdout || r.stderr).trim());
    } catch {
      /* plain text */
    }
    return { code: r.status ?? -1, out: r.stdout, err: r.stderr, json };
  }

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-plan-'));
    sourceDb = path.join(root, 'source.db');
    targetDb = path.join(root, 'target.db');
    makeDir(root);

    sourceHandle = openDb(sourceDb);
    const engine = new Engine(sourceHandle);
    const parent = engine.createTask(HUMAN, { title: 'Parent', priority: 1, files: ['src/**'] });
    const child = engine.createTask(HUMAN, {
      title: 'Child',
      parentId: parent.id,
      files: ['src/db/**'],
      verifyCmd: 'pnpm test db',
      contract: { acceptance: ['migration runs twice'], inputs: ['the schema'] },
    });
    engine.createTask(HUMAN, { title: 'Later', dependsOn: [child.id], description: 'after the child' });

    engine.claimTask(oc1, child.id, { files: ['src/db/**'] });
    engine.setHandoff(oc1, child.id, {
      done: 'the migration',
      remaining: 'the index',
      decisions: ['snapshot at release'],
      watchOut: 'run the migration twice',
      files: ['src/db/migrations.ts'],
      verify: 'pnpm test migrations',
      branch: 'ot-2',
    });
    engine.releaseTask(oc1, child.id);
  });

  afterAll(() => {
    sourceHandle.close();
    removeDir(root);
  });

  it('round-trips tasks, parent, dependency, contract and handoff', () => {
    const plan = path.join(root, 'plan.md');
    const exported = ot(sourceDb, ['export', '--out', plan]);
    expect(exported.code).toBe(0);
    expect(readFileSync(plan, 'utf8')).toContain('### Handoff');

    const imported = ot(targetDb, ['import', plan, '--approve', '--json']);
    expect(imported.code).toBe(0);
    const result = imported.json as { imported: Array<{ ref: string; id: number; title: string }>; unresolved: unknown[] };
    expect(result.imported.map((t) => t.title)).toEqual(['Parent', 'Child', 'Later']);
    expect(result.unresolved).toEqual([]);

    const targetHandle = openDb(targetDb);
    const engine = new Engine(targetHandle);
    const parent = engine.listTasks().find((t) => t.title === 'Parent');
    const child = engine.listTasks().find((t) => t.title === 'Child');
    const later = engine.listTasks().find((t) => t.title === 'Later');
    expect(parent && child && later).toBeTruthy();
    if (parent && child && later) {
      expect(parent.status).toBe('todo');
      expect(parent.priority).toBe(1);
      expect(child.parentId).toBe(parent.id);
      expect(child.contract.acceptance).toEqual(['migration runs twice']);
      expect(child.contract.inputs).toEqual(['the schema']);
      expect(child.contract.scope.files).toEqual(['src/db/**']);
      expect(child.verifyCmd).toBe('pnpm test db');
      expect(later.dependsOn).toEqual([child.id]);

      const note = engine.events({ taskId: child.id }).find((e) => e.type === 'task.note');
      expect(note?.payload.text).toContain('handoff imported from plan');
      expect(note?.payload.text).toContain('snapshot at release');
    }
    targetHandle.close();
  });

  it('creates drafts by default and reports refs that are not in the file', () => {
    const plan = path.join(root, 'dangling.md');
    writeFileSync(
      plan,
      [
        '# OpenTask plan',
        '',
        '## OT-1  Orphan',
        '- priority: 2',
        '- parent: OT-9',
        '- needs: OT-8',
        '',
        '### Description',
        'A task whose references do not exist in this file.',
        '',
      ].join('\n'),
      'utf8',
    );
    const db = path.join(root, 'dangling.db');
    const run = ot(db, ['import', plan, '--json']);
    expect(run.code).toBe(0);
    const result = run.json as { imported: Array<{ id: number }>; unresolved: Array<{ target: string; kind: string }> };
    expect(result.unresolved.map((u) => `${u.kind}:${u.target}`).sort()).toEqual(['needs:OT-8', 'parent:OT-9']);

    const dangling = openDb(db);
    const engine = new Engine(dangling);
    expect(engine.getTask(result.imported[0]?.id ?? 0).status).toBe('draft');
    dangling.close();
  });
  it('refuses duplicate refs and a file it cannot read', () => {
    const dup = path.join(root, 'duplicate.md');
    writeFileSync(dup, ['# Plan', '', '## OT-1  One', '', '## OT-1  Two', ''].join('\n'), 'utf8');
    const rejected = ot(path.join(root, 'dup.db'), ['import', dup, '--json']);
    expect(rejected.code).toBe(1);
    expect((rejected.json as { error: { code: string } }).error.code).toBe('E_INVALID_INPUT');
    expect((rejected.json as { error: { message: string } }).error.message).toContain('more than once');

    const missing = ot(path.join(root, 'missing.db'), ['import', path.join(root, 'nope.md'), '--json']);
    expect(missing.code).toBe(1);
    expect((missing.json as { error: { code: string } }).error.code).toBe('E_INVALID_INPUT');
    expect((missing.json as { error: { message: string } }).error.message).toContain('cannot read');
  });

  it('refuses a plan whose refs form a cycle and creates nothing', () => {
    const cyclic = path.join(root, 'cycle.md');
    writeFileSync(
      cyclic,
      ['# Plan', '', '## OT-1  A', '- needs: OT-2', '', '## OT-2  B', '- needs: OT-1', ''].join('\n'),
      'utf8',
    );
    const db = path.join(root, 'cycle.db');
    const run = ot(db, ['import', cyclic, '--json']);
    expect(run.code).toBe(1);
    expect((run.json as { error: { code: string } }).error.code).toBe('E_CYCLE');

    const handle = openDb(db);
    expect(new Engine(handle).listTasks()).toEqual([]);
    handle.close();
  });

  it('exports one task with its subtasks only', () => {
    const plan = path.join(root, 'subtree.md');
    const subtree = openDb(sourceDb);
    const engine = new Engine(subtree);
    const parent = engine.listTasks().find((t) => t.title === 'Parent');
    expect(ot(sourceDb, ['export', String(parent?.id), '--out', plan]).code).toBe(0);

    const tasks = parsePlan(readFileSync(plan, 'utf8'));
    expect(tasks.map((t) => t.title)).toEqual(['Parent', 'Child']);
    expect(exportPlan(engine.listTasks(), parent?.id)).not.toContain('Later');
    subtree.close();
  });
});
