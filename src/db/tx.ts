import { OpenTaskError } from '../shared/errors.js';
import type { Db } from './sqlite.js';

const depth = new WeakMap<Db, number>();

/**
 * Run `fn` in a write transaction. The outermost call takes the write lock up front
 * (BEGIN IMMEDIATE), so two processes cannot interleave a read-check-write sequence.
 * Nested calls become savepoints.
 */
export function inTransaction<T>(db: Db, fn: () => T): T {
  const d = depth.get(db) ?? 0;

  if (d === 0) {
    try {
      db.exec('BEGIN IMMEDIATE');
    } catch (e) {
      if (e instanceof Error && /locked|busy/i.test(e.message)) {
        throw new OpenTaskError('E_BUSY', 'the database is busy, try again in a moment');
      }
      throw e;
    }
    depth.set(db, 1);
    try {
      const result = fn();
      db.exec('COMMIT');
      return result;
    } catch (e) {
      try {
        db.exec('ROLLBACK');
      } catch {
        /* already rolled back */
      }
      throw e;
    } finally {
      depth.set(db, 0);
    }
  }

  const name = `sp_${d}`;
  db.exec(`SAVEPOINT ${name}`);
  depth.set(db, d + 1);
  try {
    const result = fn();
    db.exec(`RELEASE ${name}`);
    return result;
  } catch (e) {
    db.exec(`ROLLBACK TO ${name}`);
    db.exec(`RELEASE ${name}`);
    throw e;
  } finally {
    depth.set(db, d);
  }
}
