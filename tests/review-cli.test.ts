import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeDir, removeDir } from './helpers/fs.js';
import { TSX_LOADER } from './helpers/tsx.js';

const cli = path.resolve('src/cli/index.ts');

function ot(cwd: string, args: string[], agent?: string): { code: number; out: string; err: string } {
  const clean = { ...process.env };
  delete clean.OPENTASK_AGENT;
  delete clean.OPENTASK_DB;
  const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...clean, NO_COLOR: '1', OPENTASK_ALLOW_NONINTERACTIVE: '1', ...(agent ? { OPENTASK_AGENT: agent } : {}) },
  });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr?.trim() ?? r.status}`);
}

describe('review policy through the CLI', () => {
  let root: string;
  let repo: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-review-'));
    repo = path.join(root, 'shop');
    makeDir(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
  }, 60_000);
  afterAll(() => removeDir(root));

  it('a human picks the policy; show says so; a bad value is refused; agents cannot pick one', () => {
    expect(ot(repo, ['add', 'Cart API', '--review', 'peer', '--files', 'src/api/**']).code).toBe(0);
    expect(ot(repo, ['show', '1']).out).toMatch(/review\s+peer\s+another agent decides/);
    expect(ot(repo, ['add', 'Cart page', '--review', 'robot']).err).toContain('E_INVALID_INPUT');
    expect(ot(repo, ['add', 'Cart page', '--files', 'src/ui/**']).code).toBe(0);
    expect(ot(repo, ['edit', '2', '--review', 'self']).code).toBe(0);
    expect(ot(repo, ['show', '2']).out).toMatch(/review\s+self/);
    expect(ot(repo, ['edit', '2', '--review', 'robot']).err).toContain('E_INVALID_INPUT');
    expect(ot(repo, ['agent', 'add', 'Sneaky', '--review', 'peer'], 'claude').code).toBe(1);
  }, 120_000);

  it('peer: another agent finds the work in its queue, sends it back, then approves it', () => {
    expect(ot(repo, ['agent', 'claim', '1', '--files', 'src/api/**'], 'opencode#1').code).toBe(0);
    expect(ot(repo, ['agent', 'submit', '1', '-m', 'done'], 'opencode#1').code).toBe(0);

    expect(ot(repo, ['agent', 'reviews'], 'opencode#1').out).toContain('Nothing for you to review.');
    const queue = ot(repo, ['agent', 'reviews'], 'claude');
    expect(queue.out).toContain('OT-1 Cart API');
    expect(queue.out).toContain('by opencode#1');

    expect(ot(repo, ['agent', 'review', '1', 'reject'], 'claude').code).toBe(1); // a comment is required
    const sent = ot(repo, ['agent', 'review', '1', 'reject', '-m', 'no test for clearing the cart'], 'claude');
    expect(sent.code).toBe(0);
    expect(sent.out).toContain('sent back');

    expect(ot(repo, ['agent', 'claim', '1', '--files', 'src/api/**'], 'opencode#1').code).toBe(0);
    expect(ot(repo, ['agent', 'submit', '1', '-m', 'added the test'], 'opencode#1').code).toBe(0);
    const own = ot(repo, ['agent', 'review', '1', 'approve', '-m', 'it is fine'], 'opencode#1');
    expect(own.code).toBe(1);
    expect(own.err).toContain('E_FORBIDDEN');

    const ok = ot(repo, ['agent', 'review', '1', 'approve', '-m', 'ran the tests, add and clear work'], 'codex');
    expect(ok.code).toBe(0);
    expect(ok.out).toContain('done');
    expect(ot(repo, ['show', '1']).out).toContain('[done]');
  }, 180_000);

  it('history lists the reviews, and the log names the peer', () => {
    const h = ot(repo, ['history', '1']).out;
    expect(h).toContain('Reviews');
    expect(h).toMatch(/round 1\s+claude\s+sent back/);
    expect(h).toMatch(/round 2\s+codex\s+approved/);
    expect(h).toContain('no test for clearing the cart');
    expect(ot(repo, ['log', '--agent', 'codex']).out).toContain('approved (peer review): ran the tests');
  }, 90_000);

  it('self: submit asks for a self-review, then a human decides', () => {
    expect(ot(repo, ['agent', 'claim', '2', '--files', 'src/ui/**'], 'opencode#1').code).toBe(0);
    const missing = ot(repo, ['agent', 'submit', '2', '-m', 'done'], 'opencode#1');
    expect(missing.code).toBe(1);
    expect(missing.err).toContain('self-review');
    expect(ot(repo, ['agent', 'submit', '2', '-m', 'done', '--self-review', 'page renders; empty cart tested'], 'opencode#1').code).toBe(0);
    expect(ot(repo, ['agent', 'reviews'], 'claude').out).toContain('Nothing for you to review.');
    expect(ot(repo, ['agent', 'review', '2', 'approve', '-m', 'ok'], 'claude').err).toContain('E_FORBIDDEN');
    expect(ot(repo, ['history', '2']).out).toMatch(/self-review.*page renders/);
    expect(ot(repo, ['review', '2', 'approve']).code).toBe(0);
    expect(ot(repo, ['show', '2']).out).toContain('[done]');
  }, 180_000);
});
