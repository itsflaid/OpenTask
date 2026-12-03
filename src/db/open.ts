import { OpenTaskError } from '../shared/errors.js';
import { MIGRATIONS } from './migrations.js';
import type { Db } from './sqlite.js';
import { openRaw } from './sqlite.js';
import { inTransaction } from './tx.js';

function userVersion(db: Db): number {
  const row = db.prepare('PRAGMA user_version').get() as unknown as { user_version: number };
  return row.user_version;
}

export const LATEST_SCHEMA_VERSION = MIGRATIONS[MIGRATIONS.length - 1]?.version ?? 0;

/** Bring the schema up to date. Refuses a database written by a newer opentask. */
export function migrate(db: Db): void {
  const current = userVersion(db);
  if (current > LATEST_SCHEMA_VERSION) {
    throw new OpenTaskError(
      'E_SCHEMA_TOO_NEW',
      `this database uses schema v${current} but this opentask only understands up to v${LATEST_SCHEMA_VERSION}. Upgrade opentask.`,
      { current, latest: LATEST_SCHEMA_VERSION },
    );
  }
  if (current === LATEST_SCHEMA_VERSION) return;

  inTransaction(db, () => {
    // Re-read under the write lock: another process may have migrated while we waited.
    const now = userVersion(db);
    for (const m of MIGRATIONS) {
      if (m.version > now) {
        db.exec(m.sql);
        db.exec(`PRAGMA user_version = ${m.version}`);
      }
    }
  });
}

export function openDb(path: string): Db {
  const db = openRaw(path);
  db.exec('PRAGMA busy_timeout = 5000');
  db.exec('PRAGMA foreign_keys = ON');
  if (path !== ':memory:') db.exec('PRAGMA journal_mode = WAL');
  db.exec('PRAGMA synchronous = NORMAL');
  migrate(db);
  return db;
}
