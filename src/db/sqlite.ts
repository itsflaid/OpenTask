/**
 * The only file that touches the SQLite driver. Everything else imports `Db` from here.
 * Swapping the driver (for example to better-sqlite3) means changing this file and tx.ts.
 *
 * node:sqlite ships with Node, so there is no native build step on install.
 * Node prints an ExperimentalWarning on load; it is filtered here so CLI output stays clean.
 */
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';

export type Db = DatabaseSync;
export type Param = string | number | null;

const require = createRequire(import.meta.url);

function loadModule(): typeof import('node:sqlite') {
  const original = process.emitWarning;
  process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
    const text = typeof warning === 'string' ? warning : warning.message;
    if (/sqlite/i.test(text)) return;
    return (original as (...a: unknown[]) => void).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return require('node:sqlite') as typeof import('node:sqlite');
  } finally {
    process.emitWarning = original;
  }
}

const sqlite = loadModule();

export function openRaw(path: string): Db {
  return new sqlite.DatabaseSync(path);
}
