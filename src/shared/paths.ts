import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

export interface Location {
  /** Absolute path of the SQLite file. */
  dbPath: string;
  /** How the path was decided. */
  mode: 'env' | 'git' | 'local';
  /** Top level of the current worktree (or the cwd outside git). */
  worktreeRoot: string;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync('git', args, {
      cwd,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
  } catch {
    return null;
  }
}

/**
 * Decide where the database lives.
 * Inside a git repo it sits in the git common dir, which every worktree of the repo shares.
 * That is how two agents in two worktrees see the same tasks.
 */
export function locate(cwd: string, env: NodeJS.ProcessEnv = process.env): Location {
  const top = git(cwd, ['rev-parse', '--show-toplevel']);
  const worktreeRoot = path.resolve(top ?? cwd);

  if (env.OPENTASK_DB) {
    const dbPath = path.resolve(cwd, env.OPENTASK_DB);
    mkdirSync(path.dirname(dbPath), { recursive: true });
    return { dbPath, mode: 'env', worktreeRoot };
  }

  const common = git(cwd, ['rev-parse', '--git-common-dir']);
  if (common) {
    const dir = path.join(path.resolve(cwd, common), 'opentask');
    mkdirSync(dir, { recursive: true });
    return { dbPath: path.join(dir, 'opentask.db'), mode: 'git', worktreeRoot };
  }

  const dir = path.join(path.resolve(cwd), '.opentask');
  mkdirSync(dir, { recursive: true });
  return { dbPath: path.join(dir, 'opentask.db'), mode: 'local', worktreeRoot };
}
