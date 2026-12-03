import { spawnSync } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION } from '../src/db/open.js';
import { openRaw } from '../src/db/sqlite.js';
import type { DoctorReport } from '../src/cli/doctor.js';
import { makeDir, removeDir } from './helpers/fs.js';
import { TSX_LOADER } from './helpers/tsx.js';

const cli = path.resolve('src/cli/index.ts');

function git(cwd: string, ...args: string[]): void {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${r.stderr?.trim() ?? r.status}`);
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

describe('opentask doctor', () => {
  let root: string;

  function freshRepo(name: string): string {
    const dir = path.join(root, name);
    makeDir(dir);
    git(dir, 'init', '-q', '-b', 'main');
    git(dir, '-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'init');
    return dir;
  }

  function dbFile(repo: string): string {
    return path.join(repo, '.git', 'opentask', 'opentask.db');
  }

  beforeAll(() => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-doctor-'));
  });
  afterAll(() => removeDir(root));

  it('reports a healthy board, the effective identity and leaves the board alone', () => {
    const repo = freshRepo('healthy');
    expect(ot(repo, ['init']).code).toBe(0);

    const run = ot(repo, ['doctor', '--json']);
    expect(run.code).toBe(0);
    const report = run.json as DoctorReport;
    expect(report.ok).toBe(true);
    expect(report.database.mode).toBe('git');
    expect(report.database.exists).toBe(true);
    expect(report.schema.current).toBe(LATEST_SCHEMA_VERSION);
    expect(report.skills.claude.length).toBeGreaterThan(0);
    expect(report.skills.agents.length).toBeGreaterThan(0);
    expect(report.checks.filter((c) => c.status === 'fail')).toEqual([]);

    const text = ot(repo, ['doctor']);
    expect(text.code).toBe(0);
    expect(text.out).toContain('OpenTask doctor');
    expect(text.out).toContain('All checks passed.');
    expect(text.out).not.toMatch(/\u001b\[/);

    const named = ot(repo, ['doctor', '--json'], { OPENTASK_AGENT: 'claude#9' });
    expect((named.json as DoctorReport).identity).toEqual({ name: 'claude#9', source: 'env' });

    // Diagnosis must not add tasks or claims.
    const board = ot(repo, ['list', '--json']);
    expect((board.json as { tasks: unknown[] }).tasks).toEqual([]);
  });

  it('fails when one of the skill folders is missing', () => {
    const repo = freshRepo('no-skills');
    expect(ot(repo, ['init']).code).toBe(0);
    removeDir(path.join(repo, '.agents', 'skills'));

    const run = ot(repo, ['doctor', '--json']);
    expect(run.code).toBe(1);
    const report = run.json as DoctorReport;
    expect(report.ok).toBe(false);
    const skills = report.checks.find((c) => c.name === 'skills');
    expect(skills?.status).toBe('fail');
    expect(skills?.detail).toContain('.agents/skills');

    const text = ot(repo, ['doctor']);
    expect(text.code).toBe(1);
    expect(text.out).toContain('opentask init');
    expect(text.out).toContain('1 check failed');
  });

  it('refuses a database written by a newer opentask without migrating it', () => {
    const repo = freshRepo('too-new');
    expect(ot(repo, ['init']).code).toBe(0);

    const newer = LATEST_SCHEMA_VERSION + 1;
    const db = openRaw(dbFile(repo));
    db.exec(`PRAGMA user_version = ${newer}`);
    db.close();

    const run = ot(repo, ['doctor', '--json']);
    expect(run.code).toBe(1);
    const report = run.json as DoctorReport;
    expect(report.ok).toBe(false);
    expect(report.schema.current).toBe(newer);
    const schema = report.checks.find((c) => c.name === 'schema');
    expect(schema?.status).toBe('fail');
    expect(schema?.detail).toContain(`v${newer}`);

    const after = openRaw(dbFile(repo));
    const row = after.prepare('PRAGMA user_version').get() as unknown as { user_version: number };
    after.close();
    expect(row.user_version).toBe(newer);
  });

  it('fails when the repository has no database yet', () => {
    const repo = freshRepo('no-db');
    const run = ot(repo, ['doctor', '--json']);
    expect(run.code).toBe(1);
    const report = run.json as DoctorReport;
    expect(report.database.exists).toBe(false);
    const database = report.checks.find((c) => c.name === 'database');
    expect(database?.status).toBe('fail');
    expect(database?.hint).toContain('opentask init');
  });
});
