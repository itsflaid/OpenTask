import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeDir, removeDir } from './helpers/fs.js';
import { TSX_LOADER } from './helpers/tsx.js';

const cli = path.resolve('src/cli/index.ts');

function run(cwd: string, args: string[], env: Record<string, string> = {}): { code: number; out: string; err: string } {
  const clean = { ...process.env };
  delete clean.OPENTASK_AGENT;
  delete clean.OPENTASK_DB;
  const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, ...args], {
    cwd,
    encoding: 'utf8',
    // The repo under test lives outside this project, so tell tsx which tsconfig (JSX setting) to use.
    env: { ...clean, TSX_TSCONFIG_PATH: path.resolve('tsconfig.json'), NO_COLOR: '1', OPENTASK_ALLOW_NONINTERACTIVE: '1', ...env },
  });
  return { code: r.status ?? -1, out: r.stdout, err: r.stderr };
}

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.error?.message ?? r.stderr?.trim() ?? r.status}`);
}

describe('opentask board', () => {
  let root: string;
  let repo: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-board-'));
    repo = path.join(root, 'shop');
    makeDir(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    expect(run(repo, ['add', 'Cart schema', '--files', 'db/**']).code).toBe(0);
    expect(run(repo, ['add', 'Cart API', '--files', 'src/api/**']).code).toBe(0);
  }, 60_000);
  afterAll(() => removeDir(root));

  it('prints one plain frame with --once, sized by --width and --height', () => {
    const r = run(repo, ['board', '--once', '--width', '100', '--height', '24']);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    expect(r.out).toContain('OpenTask');
    expect(r.out).toContain('shop');
    expect(r.out).toContain('OT-1 Cart schema');
    expect(r.out).toContain('OT-2 Cart API');
    // No color codes without a terminal color request.
    expect(r.out).not.toMatch(/\u001b\[[0-9;]*m/);
    const lines = r.out.replace(/\n$/, '').split('\n');
    expect(lines.length).toBeLessThanOrEqual(24);
    for (const l of lines) expect([...l].length).toBeLessThanOrEqual(100);
  }, 60_000);

  it('uses only ASCII with OPENTASK_ASCII', () => {
    const r = run(repo, ['board', '--once', '--width', '100', '--height', '24'], { OPENTASK_ASCII: '1' });
    expect(r.code).toBe(0);
    // eslint-disable-next-line no-control-regex
    expect(r.out).toMatch(/^[\x00-\x7f]*$/);
  }, 60_000);

  it('refuses an agent session, with or without --once', () => {
    for (const args of [['board'], ['board', '--once']]) {
      const r = run(repo, args, { OPENTASK_AGENT: 'opencode#1' });
      expect(r.code).toBe(1);
      expect(r.err).toContain('E_FORBIDDEN');
    }
  }, 60_000);

  it('does not start the interactive board without a terminal', () => {
    const r = run(repo, ['board']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('E_FORBIDDEN');
    expect(r.err).toContain('board --once');
  }, 60_000);

  it('rejects a size that cannot be drawn', () => {
    for (const w of ['5', 'wide', '9000']) {
      const r = run(repo, ['board', '--once', '--width', w]);
      expect(r.code).toBe(1);
      expect(r.err).toContain('E_INVALID_INPUT');
    }
  }, 60_000);
});
