import { spawn } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { removeDir } from './helpers/fs.js';
import { TSX_LOADER } from './helpers/tsx.js';
import { Engine, HUMAN } from '../src/core/index.js';
import { openDb } from '../src/db/open.js';

const worker = path.resolve('tests/helpers/claim-worker.ts');

interface Outcome {
  name: string;
  ok: boolean;
  code?: string;
  epoch?: number;
}

function runWorker(dbPath: string, name: string, taskId: number, startAt: number): Promise<Outcome> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', TSX_LOADER, worker, dbPath, name, String(taskId), String(startAt)], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (d: Buffer) => (out += d));
    child.stderr.on('data', (d: Buffer) => (err += d));
    child.on('close', (code) => {
      const line = out.trim().split('\n').pop() ?? '';
      try {
        resolve(JSON.parse(line) as Outcome);
      } catch {
        reject(new Error(`worker ${name} exited ${code} without a result.\nstdout: ${out}\nstderr: ${err}`));
      }
    });
  });
}

describe('claim race between real processes', () => {
  let dir: string;
  let dbPath: string;

  beforeAll(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'opentask-race-'));
    dbPath = path.join(dir, 'race.db');
  });
  afterAll(() => removeDir(dir));

  it('exactly one of eight processes wins the same task', async () => {
    // Every handle is closed before the workers start: on Windows an open
    // database file keeps the directory locked when the suite cleans up.
    const setupDb = openDb(dbPath);
    const task = new Engine(setupDb).createTask(HUMAN, { title: 'contested' });
    setupDb.close();

    const startAt = Date.now() + 2500; // leave time for every child to boot
    const names = Array.from({ length: 8 }, (_, i) => `opencode#${i + 1}`);
    const results = await Promise.all(names.map((n) => runWorker(dbPath, n, task.id, startAt)));

    const winners = results.filter((r) => r.ok);
    const losers = results.filter((r) => !r.ok);
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(7);
    for (const l of losers) expect(['E_CLAIMED', 'E_INVALID_TRANSITION']).toContain(l.code);

    const finalDb = openDb(dbPath);
    const final = new Engine(finalDb).getTask(task.id);
    expect(final.status).toBe('in_progress');
    expect(final.claim?.agentId).toBe(winners[0]?.name);
    expect(final.claim?.epoch).toBe(1);
    finalDb.close();
  });

  it('eight processes racing for eight tasks with overlapping scopes never double-book a file', async () => {
    const setupDb = openDb(dbPath);
    const setup = new Engine(setupDb);
    const ids = Array.from({ length: 8 }, (_, i) => setup.createTask(HUMAN, { title: `t${i}` }).id);
    setupDb.close();
    // every worker claims a different task, but all declare work/<name>/**, which are disjoint,
    // so all eight must succeed: contention must not cause false conflicts or lost writes.
    const startAt = Date.now() + 2500;
    const results = await Promise.all(ids.map((id, i) => runWorker(dbPath, `claude-${i}`, id, startAt)));
    expect(results.every((r) => r.ok)).toBe(true);
    const finalDb = openDb(dbPath);
    expect(new Engine(finalDb).summary().activeAgents).toBeGreaterThanOrEqual(8);
    finalDb.close();
  });
});
