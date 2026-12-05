import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeDir, removeDir } from './helpers/fs.js';
import { TSX_LOADER } from './helpers/tsx.js';

const cli = path.resolve('src/cli/index.ts');

function ot(cwd: string, args: string[], env: Record<string, string> = {}): { code: number; out: string; err: string } {
  const clean = { ...process.env };
  delete clean.OPENTASK_AGENT;
  delete clean.OPENTASK_DB;
  const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...clean, NO_COLOR: '1', OPENTASK_ALLOW_NONINTERACTIVE: '1', ...env },
  });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr?.trim() ?? r.status}`);
}

describe('opentask log and history', () => {
  let root: string;
  let repo: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-history-'));
    repo = path.join(root, 'shop');
    makeDir(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    expect(ot(repo, ['add', 'Cart schema', '--files', 'db/**']).code).toBe(0);
    expect(ot(repo, ['add', 'Cart API', '--files', 'src/api/**']).code).toBe(0);
    expect(ot(repo, ['agent', 'claim', '1', '--files', 'db/**'], { OPENTASK_AGENT: 'opencode#1' }).code).toBe(0);
    expect(ot(repo, ['agent', 'note', '1', 'tables written'], { OPENTASK_AGENT: 'opencode#1' }).code).toBe(0);
    expect(ot(repo, ['agent', 'claim', '2', '--files', 'src/api/**'], { OPENTASK_AGENT: 'claude' }).code).toBe(0);
  }, 90_000);
  afterAll(() => removeDir(root));

  it('log filters by agent', () => {
    const r = ot(repo, ['log', '--agent', 'opencode#1']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('tables written');
    expect(r.out).not.toContain('claude');
    expect(ot(repo, ['log', '--agent', 'nobody']).out).toContain('Nothing matches.');
  }, 60_000);

  it('log filters by type, time and task, and --json returns events', () => {
    expect(ot(repo, ['log', '--type', 'task.note']).out).toContain('tables written');
    expect(ot(repo, ['log', '--type', 'task.note']).out).not.toContain('claimed');
    expect(ot(repo, ['log', '--since', '1h', '--task', '2']).out).toContain('claimed');
    expect(ot(repo, ['log', '--since', 'tomorrow']).code).toBe(1);
    const j = JSON.parse(ot(repo, ['log', '--agent', 'claude', '--json']).out) as Array<{ actor: string }>;
    expect(j.length).toBeGreaterThan(0);
    expect(j.every((e) => e.actor === 'agent:claude')).toBe(true);
    const bad = ot(repo, ['log', '-n', '0']);
    expect(bad.code).toBe(1);
    expect(bad.err).toContain('E_INVALID_INPUT');
  }, 90_000);

  it('history shows who held the task and the timeline', () => {
    const r = ot(repo, ['history', 'OT-1']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('OT-1  Cart schema');
    expect(r.out).toContain('Held by');
    expect(r.out).toContain('opencode#1  epoch 1');
    expect(r.out).toContain('still holding');
    expect(r.out).toContain('Timeline');
    expect(r.out).toContain('tables written');
    const j = JSON.parse(ot(repo, ['history', '1', '--json']).out) as { claims: unknown[]; events: unknown[] };
    expect(j.claims).toHaveLength(1);
    expect(ot(repo, ['history', '99']).err).toContain('E_NOT_FOUND');
    expect(ot(repo, ['history', 'x']).err).toContain('E_INVALID_INPUT');
  }, 90_000);
});
