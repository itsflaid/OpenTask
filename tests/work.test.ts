import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { TaskView } from '../src/core/types.js';
import type { WorkResult } from '../src/cli/work.js';
import { makeDir, removeDir } from './helpers/fs.js';
import { TSX_LOADER } from './helpers/tsx.js';

const cli = path.resolve('src/cli/index.ts');

function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr?.trim() ?? r.status}`);
  return (r.stdout ?? '').trim();
}

interface Run {
  code: number;
  out: string;
  err: string;
  json: unknown;
}

function ot(cwd: string, args: string[], env: Record<string, string> = {}): Run {
  const clean = { ...process.env };
  delete clean.OPENTASK_AGENT;
  delete clean.OPENTASK_DB;
  const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...clean, NO_COLOR: '1', OPENTASK_ALLOW_NONINTERACTIVE: '1', ...env },
  });
  let json: unknown = null;
  try {
    json = JSON.parse((r.stdout || r.stderr).trim());
  } catch {
    /* plain text output */
  }
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr, json };
}

describe('opentask work', () => {
  let root: string;

  function freshRepo(name: string): string {
    const dir = path.join(root, name);
    makeDir(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    return dir;
  }

  function addTask(repo: string, files = 'src/**', ...extra: string[]): number {
    const r = ot(repo, ['add', 'A task', '--files', files, '--json', ...extra]);
    expect(r.code).toBe(0);
    return (r.json as { id: number }).id;
  }

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-work-'));
  });
  afterAll(() => removeDir(root));

  it('creates a worktree and branch, claims the task and reports the next step', () => {
    const repo = freshRepo('create');
    const id = addTask(repo);
    const wt = path.join(root, 'create-wt');

    const run = ot(repo, ['work', String(id), '--as', 'opencode#1', '--branch', 'oc1', '--path', wt, '--json']);
    expect(run.code).toBe(0);
    const result = run.json as WorkResult;
    expect(result.worktree).toBe(path.resolve(wt));
    expect(result.branch).toBe('oc1');
    expect(result.agent).toBe('opencode#1');
    expect(result.task.status).toBe('in_progress');
    expect(result.task.claim?.agentId).toBe('opencode#1');
    expect(result.task.claim?.worktree).toBe(path.resolve(wt));
    expect(result.task.claim?.scope).toEqual(['src/**']);

    expect(existsSync(wt)).toBe(true);
    expect(git(wt, 'rev-parse', '--abbrev-ref', 'HEAD')).toBe('oc1');
    expect(git(repo, 'branch', '--list', 'oc1')).toContain('oc1');

    const text = ot(repo, ['work', String(addTask(repo, 'docs/**')), '--as', 'claude', '--path', path.join(root, 'create-wt2')]);
    expect(text.code).toBe(0);
    expect(text.out).toContain('worktree');
    expect(text.out).toContain('OPENTASK_AGENT=claude');
  });

  it('derives the agent name from the worktree folder when --as is omitted', () => {
    const repo = freshRepo('derive');
    const id = addTask(repo);
    const wt = path.join(root, 'derive-wt');

    const run = ot(repo, ['work', String(id), '--path', wt, '--json']);
    expect(run.code).toBe(0);
    const result = run.json as WorkResult;
    expect(result.agent).toBe('agent@derive-wt');
    expect(result.task.claim?.agentId).toBe('agent@derive-wt');
  });

  it('refuses a task reserved for another agent and creates nothing', () => {
    const repo = freshRepo('reserved');
    const add = ot(repo, ['add', 'Reserved', '--for', 'claude', '--json']);
    const id = (add.json as { id: number }).id;
    const wt = path.join(root, 'reserved-wt');

    const run = ot(repo, ['work', String(id), '--as', 'opencode#1', '--path', wt, '--json']);
    expect(run.code).toBe(1);
    expect((run.json as { error: { code: string } }).error.code).toBe('E_NOT_ASSIGNED');
    expect(existsSync(wt)).toBe(false);

    const show = ot(repo, ['show', String(id), '--json']);
    const task = (show.json as { task: TaskView }).task;
    expect(task.status).toBe('todo');
    expect(task.claim).toBeNull();
  });

  it('does not create a worktree when the branch already exists, and leaves the task unclaimed', () => {
    const repo = freshRepo('branch-exists');
    const id = addTask(repo);
    git(repo, 'branch', 'taken');
    const wt = path.join(root, 'branch-wt');

    const run = ot(repo, ['work', String(id), '--branch', 'taken', '--path', wt]);
    expect(run.code).toBe(1);
    expect(run.err).toContain('already exists');
    expect(existsSync(wt)).toBe(false);

    const show = ot(repo, ['show', String(id), '--json']);
    expect((show.json as { task: TaskView }).task.claim).toBeNull();
  });

  it('refuses a claimed task and does not create a second worktree', () => {
    const repo = freshRepo('claimed');
    const id = addTask(repo);
    expect(ot(repo, ['work', String(id), '--as', 'opencode#1', '--path', path.join(root, 'claimed-a')]).code).toBe(0);

    const second = ot(repo, ['work', String(id), '--as', 'opencode#2', '--branch', 'second', '--path', path.join(root, 'claimed-b'), '--json']);
    expect(second.code).toBe(1);
    expect((second.json as { error: { code: string } }).error.code).toBe('E_CLAIMED');
    expect(existsSync(path.join(root, 'claimed-b'))).toBe(false);
  });

  it('refuses outside a git repository', () => {
    const dir = path.join(root, 'not-git');
    makeDir(dir);
    const run = ot(dir, ['work', '1', '--json']);
    expect(run.code).toBe(1);
    expect((run.json as { error: { code: string } }).error.code).toBe('E_INVALID_INPUT');
    expect((run.json as { error: { message: string } }).error.message).toContain('git repository');
  });
});
