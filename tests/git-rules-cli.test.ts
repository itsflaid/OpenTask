import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { DoctorReport } from '../src/cli/doctor.js';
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

describe('agent git rules', () => {
  let root: string;
  let globalConfig: string;
  let env: Record<string, string>;

  function freshRepo(name: string): string {
    const dir = path.join(root, name);
    makeDir(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    return dir;
  }

  function message(name: string, text: string): string {
    const file = path.join(root, `${name}.txt`);
    writeFileSync(file, text, 'utf8');
    return file;
  }

  const agent = (): Record<string, string> => ({ ...env, OPENTASK_AGENT: 'opencode#1' });

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-gitrules-'));
    globalConfig = path.join(root, 'global.gitconfig');
    writeFileSync(globalConfig, '[user]\n\tname = Flaid\n\temail = flaid@example.com\n', 'utf8');
    env = { GIT_CONFIG_GLOBAL: globalConfig, GIT_CONFIG_NOSYSTEM: '1' };
  });
  afterAll(() => removeDir(root));

  describe('commit-msg hook', () => {
    it('hook install writes both hooks, is idempotent, and will not overwrite someone else', () => {
      const repo = freshRepo('install');
      expect(ot(repo, ['hook', 'install'], env).code).toBe(0);
      const msgHook = path.join(repo, '.git', 'hooks', 'commit-msg');
      expect(readFileSync(msgHook, 'utf8')).toContain('opentask hook message "$1"');
      expect(readFileSync(path.join(repo, '.git', 'hooks', 'pre-commit'), 'utf8')).toContain('opentask hook check');
      expect(ot(repo, ['hook', 'install'], env).code).toBe(0);
      writeFileSync(msgHook, '#!/bin/sh\necho mine\n', 'utf8');
      const refused = ot(repo, ['hook', 'install'], env);
      expect(refused.code).toBe(1);
      expect(refused.err).toContain('commit-msg hook already exists');
      expect(ot(repo, ['hook', 'install', '--force'], env).code).toBe(0);
    }, 120_000);

    it('lets a human write anything, and lets an agent write a plain subject with the task in the body', () => {
      const repo = freshRepo('message-ok');
      expect(ot(repo, ['hook', 'message', message('h', 'OT-3 oc1 whatever')], env).code).toBe(0);
      const ok = ot(repo, ['hook', 'message', message('a', 'Add cart schema\n\nTask: OT-3\nAgent: opencode#1\n')], agent());
      expect(ok.code).toBe(0);
      expect(ok.out).toContain('commit message ok');
    }, 90_000);

    it('rejects an agent subject with a task id or an agent name, and says what to write instead', () => {
      const repo = freshRepo('message-bad');
      const bad = ot(repo, ['hook', 'message', message('b1', 'OT-3: add cart schema\n'), '--json'], agent());
      expect(bad.code).toBe(1);
      const err = (bad.json as { error: { code: string; message: string; details: { suggestion: string; trailers: string[] } } }).error;
      expect(err.code).toBe('E_INVALID_INPUT');
      expect(err.message).toContain('mentions a task (OT-3)');
      expect(err.details.suggestion).toBe('add cart schema');
      expect(err.details.trailers).toEqual(['Task: OT-3']);

      const named = ot(repo, ['hook', 'message', message('b2', 'opencode#1 add cart schema\n')], agent());
      expect(named.code).toBe(1);
      expect(named.err).toContain('names an agent (opencode#1)');
      expect(ot(repo, ['hook', 'message', message('b3', 'x'.repeat(90) + '\n')], agent()).err).toContain('90 characters');
    }, 90_000);

    it('also rejects a clean subject on a branch that names a task or an agent', () => {
      const repo = freshRepo('message-branch');
      git(repo, 'switch', '-q', '-c', 'ot-3');
      const bad = ot(repo, ['hook', 'message', message('c1', 'Add cart schema\n')], agent());
      expect(bad.code).toBe(1);
      expect(bad.err).toContain('the branch name contains a task id (ot-3)');
      expect(ot(repo, ['hook', 'message', message('c2', 'Add cart schema\n')], env).code).toBe(0);
      git(repo, 'switch', '-q', '-c', 'feat/cart-schema');
      expect(ot(repo, ['hook', 'message', message('c3', 'Add cart schema\n')], agent()).code).toBe(0);
    }, 90_000);

    it('a real git commit goes through the hook', () => {
      const repo = freshRepo('real-commit');
      // The hook runs "opentask" from PATH; give git a shim that runs this checkout.
      const bin = path.join(root, 'bin');
      makeDir(bin);
      writeFileSync(path.join(bin, 'opentask'), `#!/bin/sh\nexec "${process.execPath}" --import "${TSX_LOADER}" "${cli}" "$@"\n`, { mode: 0o755 });
      expect(ot(repo, ['hook', 'install'], env).code).toBe(0);
      writeFileSync(path.join(repo, 'a.txt'), 'x', 'utf8');
      git(repo, 'add', 'a.txt');
      const run = (msg: string[]): { status: number | null; err: string } => {
        const r = spawnSync('git', ['-c', 'core.hooksPath=.git/hooks', 'commit', ...msg.flatMap((m) => ['-m', m])], {
          cwd: repo,
          encoding: 'utf8',
          env: { ...process.env, ...env, PATH: `${bin}${path.delimiter}${process.env.PATH ?? ''}`, NO_COLOR: '1', OPENTASK_ALLOW_NONINTERACTIVE: '1', OPENTASK_AGENT: 'opencode#1' },
        });
        return { status: r.status, err: r.stderr };
      };
      // pre-commit also runs: this agent has no claim, so claim a task first.
      expect(ot(repo, ['add', 'A task', '--files', 'a.txt'], env).code).toBe(0);
      expect(ot(repo, ['agent', 'claim', '1', '--files', 'a.txt'], agent()).code).toBe(0);
      const bad = run(['OT-1 add a']);
      expect(bad.status).not.toBe(0);
      expect(bad.err).toContain('commit message rejected');
      expect(git(repo, 'log', '--oneline').split('\n')).toHaveLength(1);
      expect(run(['Add a', 'Task: OT-1\nAgent: opencode#1']).status).toBe(0);
      expect(git(repo, 'log', '-1', '--format=%s')).toBe('Add a');
      expect(git(repo, 'log', '-1', '--format=%b')).toContain('Task: OT-1');
    }, 180_000);
  });

  describe('opentask work', () => {
    it('names the branch after the task title, not its id, and keeps names unique', () => {
      const repo = freshRepo('work');
      expect(ot(repo, ['add', 'Cart API', '--files', 'src/api/**'], env).code).toBe(0);
      expect(ot(repo, ['add', 'Cart API', '--files', 'src/other/**'], env).code).toBe(0);
      const a = ot(repo, ['work', '1', '--as', 'opencode#1', '--path', path.join(root, 'wt-a'), '--json'], env);
      expect(a.code).toBe(0);
      expect((a.json as { branch: string }).branch).toBe('feat/cart-api');
      const b = ot(repo, ['work', '2', '--as', 'opencode#2', '--path', path.join(root, 'wt-b'), '--json'], env);
      expect((b.json as { branch: string }).branch).toBe('feat/cart-api-2');
    }, 180_000);
  });

  describe('doctor', () => {
    const checks = (repo: string, e: Record<string, string>): DoctorReport['checks'] => (ot(repo, ['doctor', '--json'], e).json as DoctorReport).checks;
    const find = (cs: DoctorReport['checks'], name: string) => cs.find((c) => c.name === name);

    it('reports the global identity, optional hooks and a plain branch as fine', () => {
      const repo = freshRepo('doctor-ok');
      expect(ot(repo, ['init'], env).code).toBe(0);
      const cs = checks(repo, env);
      expect(find(cs, 'git identity')).toMatchObject({ status: 'ok', detail: 'Flaid <flaid@example.com>' });
      expect(find(cs, 'git hooks')).toMatchObject({ status: 'skip' });
      expect(find(cs, 'branch')).toMatchObject({ status: 'ok', detail: 'main' });
      expect(ot(repo, ['hook', 'install'], env).code).toBe(0);
      expect(find(checks(repo, env), 'git hooks')).toMatchObject({ status: 'ok' });
    }, 120_000);

    it('warns when the repository overrides the global identity', () => {
      const repo = freshRepo('doctor-override');
      expect(ot(repo, ['init'], env).code).toBe(0);
      git(repo, 'config', '--local', 'user.name', 'opencode#1');
      const c = find(checks(repo, env), 'git identity');
      expect(c?.status).toBe('warn');
      expect(c?.detail).toContain('overrides your global identity');
      expect(c?.hint).toContain('--unset');
    }, 120_000);

    it('warns when no identity is set at all', () => {
      const repo = freshRepo('doctor-none');
      expect(ot(repo, ['init'], env).code).toBe(0);
      const empty = path.join(root, 'empty.gitconfig');
      writeFileSync(empty, '', 'utf8');
      const c = find(checks(repo, { ...env, GIT_CONFIG_GLOBAL: empty }), 'git identity');
      expect(c?.status).toBe('warn');
      expect(c?.detail).toContain('not set');
    }, 120_000);

    it('warns about a branch that names a task or an agent', () => {
      const repo = freshRepo('doctor-branch');
      expect(ot(repo, ['init'], env).code).toBe(0);
      git(repo, 'switch', '-q', '-c', 'oc1-cart');
      const c = find(checks(repo, env), 'branch');
      expect(c?.status).toBe('warn');
      expect(c?.hint).toContain('git branch -m');
    }, 120_000);
  });
});
