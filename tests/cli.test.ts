import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeDir, removeDir } from './helpers/fs.js';
import { TSX_LOADER } from './helpers/tsx.js';
import { AGENTS_BLOCK } from '../src/cli/agents-block.js';
import { upsertAgentsBlock } from '../src/cli/init.js';

const cli = path.resolve('src/cli/index.ts');

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) {
    const why = r.error?.message ?? r.stderr?.trim() ?? `exit ${r.status}`;
    throw new Error(`git ${args.join(' ')} failed: ${why}`);
  }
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

describe('cli', () => {
  let root: string;
  let repo: string;
  let wt: string;

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-cli-'));
    repo = path.join(root, 'main');
    wt = path.join(root, 'second');
    makeDir(repo);
    git(repo, 'init', '-q', '-b', 'main');
    git(repo, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    git(repo, 'worktree', 'add', '-q', '-b', 'feature', wt);
  });
  afterAll(() => removeDir(root));

  it('two worktrees of one repo see the same tasks', () => {
    const add = ot(repo, ['add', 'Schema', '--files', 'db/**', '--json']);
    expect(add.code).toBe(0);
    const id = (add.json as { id: number }).id;

    const ready = ot(wt, ['agent', 'ready', '--json'], { OPENTASK_AGENT: 'claude' });
    expect(ready.code).toBe(0);
    expect((ready.json as Array<{ id: number }>).map((t) => t.id)).toContain(id);
  });

  it('claim, note, submit, review: the whole loop through the CLI', () => {
    const add = ot(repo, ['add', 'Auth API', '--files', 'src/api/**', '--verify', 'node -e "process.exit(0)"', '--json']);
    const id = String((add.json as { id: number }).id);

    const claim = ot(wt, ['agent', 'claim', id, '--files', 'src/api/**', '--json'], { OPENTASK_AGENT: 'opencode#1' });
    expect(claim.code).toBe(0);

    const note = ot(wt, ['agent', 'note', id, 'login', 'works'], { OPENTASK_AGENT: 'opencode#1' });
    expect(note.code).toBe(0);

    const stolen = ot(repo, ['agent', 'claim', id], { OPENTASK_AGENT: 'opencode#2' });
    expect(stolen.code).toBe(1);
    expect(stolen.err).toContain('E_CLAIMED');

    const submit = ot(wt, ['agent', 'submit', id, '-m', '9 tests pass'], { OPENTASK_AGENT: 'opencode#1' });
    expect(submit.code).toBe(0);

    const review = ot(repo, ['review', id, 'approve']);
    expect(review.code).toBe(0);
    const shown = ot(repo, ['show', id, '--json']);
    expect((shown.json as { task: { status: string } }).task.status).toBe('done');
  });

  it('refuses a scope collision with a readable message and exit code 1', () => {
    const a = ot(repo, ['add', 'A', '--files', 'lib/**', '--json']);
    const b = ot(repo, ['add', 'B', '--files', 'lib/util.ts', '--json']);
    const ida = String((a.json as { id: number }).id);
    const idb = String((b.json as { id: number }).id);
    expect(ot(repo, ['agent', 'claim', ida], { OPENTASK_AGENT: 'opencode#1' }).code).toBe(0);
    const r = ot(repo, ['agent', 'claim', idb], { OPENTASK_AGENT: 'claude' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('E_SCOPE_CONFLICT');
    expect(r.err).toContain('lib/**');
  });

  it('an agent session cannot run human-only commands', () => {
    const add = ot(repo, ['add', 'Guarded', '--json']);
    const id = String((add.json as { id: number }).id);
    for (const args of [['approve', id], ['cancel', id], ['review', id, 'approve'], ['reopen', id], ['release', id]]) {
      const r = ot(repo, args, { OPENTASK_AGENT: 'opencode#1' });
      expect(r.code, args.join(' ')).toBe(1);
      expect(r.err).toContain('E_FORBIDDEN');
    }
  });

  it('human-only commands also refuse a non-interactive shell unless allowed', () => {
    const add = ot(repo, ['add', 'NoTty', '--json']);
    const id = String((add.json as { id: number }).id);
    const r = ot(repo, ['cancel', id], { OPENTASK_ALLOW_NONINTERACTIVE: '0' });
    expect(r.code).toBe(1);
    expect(r.err).toContain('interactive terminal');
  });

  it('--as sets the identity when the environment does not carry it', () => {
    const who = ot(repo, ['agent', '--as', 'opencode#7', 'whoami', '--json']);
    expect(who.code).toBe(0);
    expect(who.json).toMatchObject({ id: 'opencode#7', provider: 'opencode' });

    const add = ot(repo, ['add', 'As test', '--files', 'as/**', '--json']);
    const id = String((add.json as { id: number }).id);
    expect(ot(repo, ['agent', '--as', 'opencode#7', 'claim', id]).code).toBe(0);
    const mine = ot(repo, ['agent', '--as', 'opencode#7', 'mine', '--json']);
    expect((mine.json as Array<{ id: number }>).map((t) => t.id)).toContain(Number(id));
    const other = ot(repo, ['agent', '--as', 'opencode#8', 'mine', '--json']);
    expect(other.json).toEqual([]);
  });

  it('an agent proposal stays a draft', () => {
    const r = ot(repo, ['agent', 'add', 'Rate limiting', '--json'], { OPENTASK_AGENT: 'claude' });
    expect((r.json as { status: string }).status).toBe('draft');
  });

  it('the human list shows the tree without color codes when NO_COLOR is set', () => {
    const r = ot(repo, ['list']);
    expect(r.code).toBe(0);
    expect(r.out).toContain('OpenTask');
    expect(r.out).not.toMatch(/\x1b\[/);
  });

  it('an unknown task id is a clean error, not a stack trace', () => {
    const r = ot(repo, ['show', '9999']);
    expect(r.code).toBe(1);
    expect(r.err).toContain('E_NOT_FOUND');
    expect(r.err).not.toContain('    at ');
  });

  it('init writes the AGENTS.md block and installs skills', () => {
    const r = ot(repo, ['init', '--json']);
    expect(r.code).toBe(0);
    const text = readFileSync(path.join(repo, 'AGENTS.md'), 'utf8');
    expect(text).toContain('opentask:begin');
    for (const dir of ['.claude', '.agents']) {
      for (const skill of ['opentask-worker', 'opentask-planner', 'opentask-handoff', 'opentask-review', 'opentask-recovery']) {
        expect(existsSync(path.join(repo, dir, 'skills', skill, 'SKILL.md')), `${dir}/skills/${skill}`).toBe(true);
      }
    }
  });

  it('init does not overwrite a skill the user edited, and --skills-target limits where it writes', () => {
    const mark = path.join(repo, '.claude', 'skills', 'opentask-worker', 'SKILL.md');
    writeFileSync(mark, 'my local edit');
    expect(ot(repo, ['init', '--json']).code).toBe(0);
    expect(readFileSync(mark, 'utf8')).toBe('my local edit');
    expect(ot(repo, ['init', '--force', '--json']).code).toBe(0);
    expect(readFileSync(mark, 'utf8')).toContain('name: opentask-worker');

    const only = path.join(root, 'only-agents');
    makeDir(only);
    git(only, 'init', '-q', '-b', 'main');
    expect(ot(only, ['init', '--skills-target', 'agents', '--json']).code).toBe(0);
    expect(existsSync(path.join(only, '.agents', 'skills', 'opentask-worker', 'SKILL.md'))).toBe(true);
    expect(existsSync(path.join(only, '.claude'))).toBe(false);
    expect(ot(only, ['init', '--skills-target', 'nope']).code).toBe(1);
  });
});

describe('AGENTS.md block', () => {
  it('stays identical to the shipped template', () => {
    expect(readFileSync('templates/agents-block.md', 'utf8')).toBe(AGENTS_BLOCK);
  });

  it('is added without touching existing text, and refreshed in place', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opentask-md-'));
    const file = path.join(dir, 'AGENTS.md');
    writeFileSync(file, '# My rules\n\nUse tabs.\n');
    expect(upsertAgentsBlock(file)).toBe('appended');
    const first = readFileSync(file, 'utf8');
    expect(first.startsWith('# My rules\n\nUse tabs.\n')).toBe(true);

    writeFileSync(file, first.replace('Use tabs.', 'Use spaces.') + '\nTrailing note.\n');
    expect(upsertAgentsBlock(file)).toBe('updated');
    const second = readFileSync(file, 'utf8');
    expect(second).toContain('Use spaces.');
    expect(second).toContain('Trailing note.');
    expect(second.match(/opentask:begin/g)).toHaveLength(1);
    removeDir(dir);
  });
});
