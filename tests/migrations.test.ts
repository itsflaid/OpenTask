import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION, migrate, openDb } from '../src/db/open.js';
import { MIGRATIONS } from '../src/db/migrations.js';
import { openRaw } from '../src/db/sqlite.js';

function version(db: ReturnType<typeof openRaw>): number {
  return (db.prepare('PRAGMA user_version').get() as unknown as { user_version: number }).user_version;
}

describe('migrations', () => {
  it('bring an empty database to the latest version', () => {
    const db = openRaw(':memory:');
    expect(version(db)).toBe(0);
    migrate(db);
    expect(version(db)).toBe(LATEST_SCHEMA_VERSION);
  });

  it('are idempotent', () => {
    const db = openRaw(':memory:');
    migrate(db);
    migrate(db);
    expect(version(db)).toBe(LATEST_SCHEMA_VERSION);
  });

  it('keep data when a database is reopened', () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'opentask-mig-'));
    const file = path.join(dir, 'x.db');
    const a = openDb(file);
    a.prepare("INSERT INTO agent (id, provider, first_seen, last_seen) VALUES ('a', 'p', 1, 1)").run();
    a.close();
    const b = openDb(file);
    expect(b.prepare('SELECT id FROM agent').all()).toHaveLength(1);
    b.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('upgrade a v1 database that already holds claims, without losing them', () => {
    const db = openRaw(':memory:');
    const first = MIGRATIONS[0];
    if (!first) throw new Error('no v1 migration');
    db.exec(first.sql);
    db.exec('PRAGMA user_version = 1');
    db.exec(`
      INSERT INTO agent (id, provider, first_seen, last_seen) VALUES ('a1','p',1,1);
      INSERT INTO task (title, status, created_by, created_at, updated_at) VALUES ('t','in_progress','human',1,1);
      INSERT INTO claim (task_id, agent_id, epoch, acquired_at, lease_sec, lease_expires_at, last_touch_at, seen_contract_version)
      VALUES (1, 'a1', 1, 1, 60, 61, 1, 1);
    `);

    migrate(db);
    expect(version(db)).toBe(LATEST_SCHEMA_VERSION);

    const claim = db.prepare('SELECT agent_id, contract_snapshot FROM claim WHERE id = 1').get() as unknown as {
      agent_id: string;
      contract_snapshot: string | null;
    };
    expect(claim.agent_id).toBe('a1');
    expect(claim.contract_snapshot).toBeNull();

    // migration 3 adds evidence; existing tasks keep no evidence
    const task = db.prepare('SELECT evidence FROM task WHERE id = 1').get() as unknown as { evidence: string | null };
    expect(task.evidence).toBeNull();

    db.exec(`
      INSERT INTO handoff (claim_id, task_id, epoch, created_by, created_at, updated_at)
      VALUES (1, 1, 1, 'a1', 2, 2);
    `);
    const handoff = db.prepare('SELECT decisions, files FROM handoff WHERE claim_id = 1').get() as unknown as {
      decisions: string;
      files: string;
    };
    expect(handoff).toEqual({ decisions: '[]', files: '[]' });
  });

  it('refuse a database written by a newer opentask instead of guessing', () => {
    const db = openRaw(':memory:');
    migrate(db);
    db.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1}`);
    expect(() => migrate(db)).toThrow(/schema v\d+ but this opentask only understands/);
    try {
      migrate(db);
    } catch (e) {
      expect((e as { code?: string }).code).toBe('E_SCHEMA_TOO_NEW');
    }
  });
});

describe('what the database enforces by itself', () => {
  function seeded() {
    const db = openDb(':memory:');
    db.exec(`
      INSERT INTO agent (id, provider, first_seen, last_seen) VALUES ('a1','p',1,1), ('a2','p',1,1);
      INSERT INTO task (title, status, created_by, created_at, updated_at) VALUES ('t','todo','human',1,1);
    `);
    return db;
  }
  const claim = (agent: string, epoch: number) =>
    `INSERT INTO claim (task_id, agent_id, epoch, acquired_at, lease_sec, lease_expires_at, last_touch_at, seen_contract_version)
     VALUES (1, '${agent}', ${epoch}, 1, 60, 61, 1, 1)`;

  it('refuses a second active claim on the same task', () => {
    const db = seeded();
    db.exec(claim('a1', 1));
    expect(() => db.exec(claim('a2', 2))).toThrow(/UNIQUE/);
  });

  it('allows a new claim once the previous one is released', () => {
    const db = seeded();
    db.exec(claim('a1', 1));
    db.exec("UPDATE claim SET released_at = 5, release_reason = 'released' WHERE task_id = 1");
    expect(() => db.exec(claim('a2', 2))).not.toThrow();
  });

  it('refuses an unknown status and a dependency on itself', () => {
    const db = seeded();
    expect(() => db.exec("UPDATE task SET status = 'finished' WHERE id = 1")).toThrow(/CHECK/);
    expect(() => db.exec('INSERT INTO dependency (task_id, depends_on_id) VALUES (1, 1)')).toThrow(/CHECK/);
  });

  it('upgrade a 0.1.0 (v3) database: tasks keep today\'s behavior and the review table works', () => {
    const db = openRaw(':memory:');
    for (const m of MIGRATIONS.filter((x) => x.version <= 3)) db.exec(m.sql);
    db.exec('PRAGMA user_version = 3');
    db.exec(`
      INSERT INTO task (title, status, created_by, created_at, updated_at) VALUES ('in review','review','human',1,1);
      INSERT INTO task (title, status, created_by, created_at, updated_at) VALUES ('finished','done','human',1,1);
    `);

    migrate(db);
    expect(version(db)).toBe(LATEST_SCHEMA_VERSION);

    const rows = db.prepare('SELECT title, status, review_policy, review_rounds, review_escalated FROM task ORDER BY id').all();
    expect(rows).toEqual([
      { title: 'in review', status: 'review', review_policy: 'human', review_rounds: 0, review_escalated: 0 },
      { title: 'finished', status: 'done', review_policy: 'human', review_rounds: 0, review_escalated: 0 },
    ]);
    db.prepare("INSERT INTO review (task_id, epoch, round, kind, reviewer, verdict, created_at) VALUES (1, 1, 1, 'human', 'human', 'approve', 5)").run();
    expect(() => db.prepare("UPDATE task SET review_policy = 'robot' WHERE id = 1").run()).toThrow();
    expect(() => db.prepare("INSERT INTO review (task_id, epoch, round, kind, reviewer, verdict, created_at) VALUES (1, 1, 1, 'peer', 'a', 'maybe', 5)").run()).toThrow();
  });
});
