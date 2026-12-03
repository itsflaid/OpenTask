import { mkdirSync, rmSync } from 'node:fs';

/**
 * Create a directory tree. `spawnSync('mkdir', ['-p', ...])` does not exist on
 * Windows, so tests go through node:fs instead of a shell.
 */
export function makeDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/**
 * Remove a directory tree. On Windows a just-closed SQLite handle or a virus
 * scanner can keep a file locked for a moment, so retry EBUSY/EPERM instead of
 * failing the whole suite in `afterAll`.
 */
export function removeDir(dir: string): void {
  rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
}
