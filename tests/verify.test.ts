import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Engine, HUMAN, agentActor, type VerifyRunner } from '../src/core/index.js';
import { openDb } from '../src/db/open.js';
import { makeDir, removeDir } from './helpers/fs.js';
import { makeEngine } from './helpers/make.js';
import { TSX_LOADER } from './helpers/tsx.js';

const oc1 = agentActor('opencode#1', 'opencode');
const oc2 = agentActor('opencode#2', 'opencode');

const okRunner: VerifyRunner = () => ({ exitCode: 0, timedOut: false, durationMs: 1, sha: 'abc123', tail: 'all good' });
const failRunner: VerifyRunner = () => ({ exitCode: 1, timedOut: false, durationMs: 1, sha: null, tail: '3 tests failed' });

function code(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e as { code?: string }).code ?? 'THROWN_NON_ERROR';
  }
  return 'NO_ERROR';
}

function engineWith(runner: VerifyRunner, extra: { verifyGate?: boolean } = {}): Engine {
  return new Engine(openDb(':memory:'), { verifyRunner: runner, ...extra });
}

describe('verify at submit', () => {
  it('runs verify_cmd in the holder worktree and stores evidence', () => {
    const engine = engineWith(okRunner);
    const t = engine.createTask(HUMAN, { title: 'x', verifyCmd: 'pnpm test', files: ['src/**'] });
    const claim = engine.claimTask(oc1, t.id, { worktree: '/repo/work' });
    const seen: Array<{ cmd: string; cwd: string; timeoutMs: number; taskId: number }> = [];
    // replace runner to capture context
    (engine as unknown as { verifyRunner: VerifyRunner }).verifyRunner = (ctx) => {
      seen.push(ctx);
      return { exitCode: 0, timedOut: false, durationMs: 5, sha: 'sha1', tail: '' };
    };
    expect(claim.task.status).toBe('in_progress');

    const v = engine.submitTask(oc1, t.id, { summary: 'done' });
    expect(v.status).toBe('review');
    expect(v.evidence?.status).toBe('passed');
    expect(v.evidence?.runs).toHaveLength(1);
    expect(v.evidence?.runs[0]?.cmd).toBe('pnpm test');
    expect(v.evidence?.runs[0]?.cwd).toBe('/repo/work');
    expect(v.evidence?.runs[0]?.sha).toBe('sha1');
    expect(seen[0]?.cmd).toBe('pnpm test');
    expect(seen[0]?.cwd).toBe('/repo/work');

    const submitted = engine.events({ taskId: t.id }).find((e) => e.type === 'task.submitted');
    expect(submitted?.payload.summary).toBe('done');
    expect((submitted?.payload.evidence as { status: string }).status).toBe('passed');
  });

  it('rejects submit when verification fails; nothing changes', () => {
    const engine = engineWith(failRunner);
    const t = engine.createTask(HUMAN, { title: 'x', verifyCmd: 'pnpm test' });
    engine.claimTask(oc1, t.id);

    const err = code(() => engine.submitTask(oc1, t.id, { summary: 'nope' }));
    expect(err).toBe('E_VERIFY_FAILED');
    const after = engine.getTask(t.id);
    expect(after.status).toBe('in_progress');
    expect(after.claim?.agentId).toBe('opencode#1');
    expect(after.evidence).toBeNull();
    expect(engine.events({ taskId: t.id }).some((e) => e.type === 'task.submitted')).toBe(false);
  });

  it('records failed evidence and still submits when the gate is off', () => {
    const engine = engineWith(failRunner, { verifyGate: false });
    const t = engine.createTask(HUMAN, { title: 'x', verifyCmd: 'pnpm test' });
    engine.claimTask(oc1, t.id);
    const v = engine.submitTask(oc1, t.id);
    expect(v.status).toBe('review');
    expect(v.evidence?.status).toBe('failed');
    expect(v.evidence?.runs[0]?.tail).toContain('3 tests failed');
  });

  it('skips verification on request, and records no verify command as none', () => {
    const engine = engineWith(okRunner);
    let calls = 0;
    (engine as unknown as { verifyRunner: VerifyRunner }).verifyRunner = () => {
      calls++;
      return { exitCode: 0, timedOut: false, durationMs: 0, sha: null, tail: '' };
    };

    const a = engine.createTask(HUMAN, { title: 'a', verifyCmd: 'x' });
    engine.claimTask(oc1, a.id);
    expect(engine.submitTask(oc1, a.id, { verify: false }).evidence?.status).toBe('skipped');
    expect(calls).toBe(0);

    const b = engine.createTask(HUMAN, { title: 'b' });
    engine.claimTask(oc1, b.id);
    expect(engine.submitTask(oc1, b.id).evidence?.status).toBe('none');
    expect(calls).toBe(0);
  });

  it('aborts if the claim changed while verification ran', () => {
    let engine!: Engine;
    const racing: VerifyRunner = () => {
      engine.releaseTask(oc1, task.id);
      return { exitCode: 0, timedOut: false, durationMs: 0, sha: null, tail: '' };
    };
    engine = engineWith(racing);
    const task = engine.createTask(HUMAN, { title: 'x', verifyCmd: 'x' });
    engine.claimTask(oc1, task.id);

    expect(code(() => engine.submitTask(oc1, task.id))).toBe('E_NOT_OWNER');
    expect(engine.getTask(task.id).status).toBe('todo');
    expect(engine.getTask(task.id).evidence).toBeNull();
  });
});

describe('integration checkpoint (--with-deps)', () => {
  it('runs verify commands of done dependencies, in order, then its own', () => {
    const engine = engineWith(okRunner);
    const runs: string[] = [];
    (engine as unknown as { verifyRunner: VerifyRunner }).verifyRunner = (ctx) => {
      runs.push(ctx.cmd);
      return { exitCode: 0, timedOut: false, durationMs: 0, sha: null, tail: '' };
    };

    const a = engine.createTask(HUMAN, { title: 'a', verifyCmd: 'test-a', files: ['a/**'] });
    const b = engine.createTask(HUMAN, { title: 'b', verifyCmd: 'test-b', files: ['b/**'] });
    for (const t of [a, b]) {
      engine.claimTask(oc1, t.id);
      engine.submitTask(oc1, t.id);
      engine.reviewTask(HUMAN, t.id, 'approve');
    }

    const integ = engine.createTask(HUMAN, { title: 'integration', verifyCmd: 'test-all', dependsOn: [a.id, b.id], files: ['src/**'] });
    engine.claimTask(oc2, integ.id);
    runs.length = 0;
    const v = engine.submitTask(oc2, integ.id, { withDeps: true });

    expect(runs).toEqual(['test-a', 'test-b', 'test-all']);
    expect(v.evidence?.runs.map((r) => r.taskId)).toEqual([a.id, b.id, integ.id]);
  });

  it('blocks integration submit when any combined check fails', () => {
    const engine = engineWith(okRunner);
    const a = engine.createTask(HUMAN, { title: 'a', verifyCmd: 'test-a', files: ['a/**'] });
    engine.claimTask(oc1, a.id);
    engine.submitTask(oc1, a.id);
    engine.reviewTask(HUMAN, a.id, 'approve');

    const integ = engine.createTask(HUMAN, { title: 'integration', dependsOn: [a.id], files: ['src/**'] });
    engine.claimTask(oc2, integ.id);
    (engine as unknown as { verifyRunner: VerifyRunner }).verifyRunner = (ctx) =>
      ctx.cmd === 'test-a'
        ? { exitCode: 1, timedOut: false, durationMs: 0, sha: null, tail: 'boom' }
        : { exitCode: 0, timedOut: false, durationMs: 0, sha: null, tail: '' };

    expect(code(() => engine.submitTask(oc2, integ.id, { withDeps: true }))).toBe('E_VERIFY_FAILED');
    expect(engine.getTask(integ.id).status).toBe('in_progress');
  });
});

describe('matchesScope', () => {
  it('matches inside patterns and plain directories, not outside', async () => {
    const { matchesScope } = await import('../src/shared/glob.js');
    expect(matchesScope('src/api/auth.ts', 'src/**')).toBe(true);
    expect(matchesScope('src/api/auth.ts', 'src/api')).toBe(true);
    expect(matchesScope('src/api/auth.ts', 'src/api/**')).toBe(true);
    expect(matchesScope('docs/readme.md', 'src/**')).toBe(false);
    expect(matchesScope('src/api/x.test.ts', 'src/**/*.test.ts')).toBe(true);
    expect(matchesScope('src/x.ts', 'src/**/*.test.ts')).toBe(false);
    expect(matchesScope('a/b/c.txt', '**/*.txt')).toBe(true);
    expect(matchesScope('src/x.ts', 'src/*.ts')).toBe(true);
    expect(matchesScope('src/a/x.ts', 'src/*.ts')).toBe(false);
    expect(matchesScope('src/x.ts', 'src/{a,x}.ts')).toBe(true);
    expect(matchesScope('src/y.ts', 'src/{a,x}.ts')).toBe(false);
  });
});

// ------------------------------------------------------------------ CLI level

const cli = path.resolve('src/cli/index.ts');

describe('verify and hook through the CLI', () => {
  let root: string;

  function ot(cwd: string, args: string[], env: Record<string, string> = {}) {
    const clean: Record<string, string> = {};
    for (const [k, v] of Object.entries(process.env)) if (v !== undefined) clean[k] = v;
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
      /* plain text */
    }
    return { code: r.status ?? -1, out: r.stdout, err: r.stderr, json };
  }

  function git(cwd: string, ...args: string[]) {
    const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  }

  function makeRepo(name: string, verifyCmd: string): { repo: string; id: number } {
    const dir = path.join(root, name);
    makeDir(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    const add = ot(dir, ['add', 'Verified', '--files', 'src/**', '--verify', verifyCmd, '--json']);
    return { repo: dir, id: (add.json as { id: number }).id };
  }

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-verify-'));
  });
  afterAll(() => removeDir(root));

  it('agent submit runs verify; a failing test blocks it; --no-verify submits as skipped', () => {
    const { repo, id } = makeRepo('cli-verify', 'node -e "process.exit(1)"');
    const agent = { OPENTASK_AGENT: 'opencode#1' };
    expect(ot(repo, ['agent', 'claim', String(id), '--files', 'src/**'], agent).code).toBe(0);

    const blocked = ot(repo, ['agent', 'submit', String(id), '-m', 'nope', '--json'], agent);
    expect(blocked.code).toBe(1);
    expect((blocked.json as { error: { code: string } }).error.code).toBe('E_VERIFY_FAILED');
    const mine = ot(repo, ['agent', 'mine', '--json'], agent);
    expect(JSON.stringify(mine.json)).toContain('in_progress');

    const skipped = ot(repo, ['agent', 'submit', String(id), '--no-verify', '--json'], agent);
    expect(skipped.code).toBe(0);
    const task = skipped.json as { evidence?: { status: string } };
    expect(task.evidence?.status).toBe('skipped');
  });

  it('agent submit passes with a green verify command', () => {
    const { repo, id } = makeRepo('cli-green', 'node -e "process.exit(0)"');
    const agent = { OPENTASK_AGENT: 'opencode#1' };
    ot(repo, ['agent', 'claim', String(id), '--files', 'src/**'], agent);
    const r = ot(repo, ['agent', 'submit', String(id), '--json'], agent);
    expect(r.code).toBe(0);
    expect((r.json as { evidence: { status: string } }).evidence.status).toBe('passed');
  });

  it('hook check allows humans, requires a claim for agents, rejects out-of-scope staging', () => {
    const { repo, id } = makeRepo('hook', 'node -e "process.exit(0)"');
    const agent = { OPENTASK_AGENT: 'opencode#1' };

    // human: always allowed
    makeDir(path.join(repo, 'docs'));
    writeFileSync(path.join(repo, 'docs', 'x.md'), 'x', 'utf8');
    git(repo, 'add', 'docs/x.md');
    expect(ot(repo, ['hook', 'check']).code).toBe(0);
    git(repo, 'reset', '-q');

    // agent without a claim
    expect(ot(repo, ['hook', 'check'], agent).code).toBe(0); // nothing staged
    git(repo, 'add', 'docs/x.md');
    expect(ot(repo, ['hook', 'check'], agent).code).toBe(1);
    git(repo, 'reset', '-q');

    // agent with a claim on src/**
    expect(ot(repo, ['agent', 'claim', String(id), '--files', 'src/**'], agent).code).toBe(0);
    makeDir(path.join(repo, 'src'));
    writeFileSync(path.join(repo, 'src', 'a.txt'), 'x', 'utf8');
    git(repo, 'add', 'src/a.txt');
    expect(ot(repo, ['hook', 'check'], agent).code).toBe(0);
    git(repo, 'add', 'docs/x.md');
    const bad = ot(repo, ['hook', 'check', '--json'], agent);
    expect(bad.code).toBe(1);
    expect((bad.json as { error: { code: string; details: { offenders: string[] } } }).error.code).toBe('E_OUT_OF_SCOPE');
    expect((bad.json as { error: { details: { offenders: string[] } } }).error.details.offenders).toContain('docs/x.md');
  });

  it('hook install writes pre-commit once and refuses to overwrite someone else hook', () => {
    const { repo } = makeRepo('hook-install', 'node -e "process.exit(0)"');
    const installed = ot(repo, ['hook', 'install']);
    expect(installed.code).toBe(0);
    const hookFile = path.join(repo, '.git', 'hooks', 'pre-commit');
    expect(readFileSync(hookFile, 'utf8')).toContain('opentask hook check');

    expect(ot(repo, ['hook', 'install']).code).toBe(0); // ours, idempotent

    writeFileSync(hookFile, '#!/bin/sh\necho custom\n', 'utf8');
    expect(ot(repo, ['hook', 'install']).code).toBe(1);
    expect(ot(repo, ['hook', 'install', '--force']).code).toBe(0);
    expect(readFileSync(hookFile, 'utf8')).toContain('opentask hook check');
  });
});
