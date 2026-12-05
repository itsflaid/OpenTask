import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import type { Actor, ClaimResult, Engine, TaskView } from '../core/index.js';
import { OpenTaskError } from '../shared/errors.js';
import { resolveAgentActor } from './identity.js';

export interface WorkOptions {
  /** Root of an existing worktree of the repository. `git worktree add` runs there. */
  repoRoot: string;
  /** Absolute path of the new worktree. */
  worktree: string;
  /** New branch to create for this worktree. */
  branch: string;
  /** Commit, branch or tag the new worktree starts from. */
  from: string;
  /** Agent name that will hold the claim. Omitted means derived from the folder. */
  as?: string;
  /** Files the claim will edit. Defaults to the contract scope. */
  files?: string[];
  leaseSec?: number;
}

export interface WorkResult {
  task: TaskView;
  claim: ClaimResult['claim'];
  worktree: string;
  branch: string;
  from: string;
  /** Agent name the claim belongs to; set it again when launching the agent. */
  agent: string;
  warnings: string[];
}

/** `base`, or `base-2`, `base-3`... when a branch of that name already exists. */
export function uniqueBranch(repoRoot: string, base: string): string {
  for (let n = 1; n < 100; n++) {
    const name = n === 1 ? base : `${base}-${n}`;
    if (!git(repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${name}`]).ok) return name;
  }
  return base;
}

function git(cwd: string, args: string[]): { ok: boolean; status: number | null; out: string; err: string } {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return { ok: r.status === 0, status: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() };
}

function gitOrThrow(cwd: string, args: string[], what: string): void {
  const r = git(cwd, args);
  if (r.ok) return;
  const why = r.err.replace(/^fatal:\s*/i, '') || `exit code ${r.status ?? 'unknown'}`;
  throw new OpenTaskError('E_INVALID_INPUT', `${what}: ${why}`);
}

/**
 * Create a worktree and branch for a task and claim it in one step.
 *
 * The claim is taken first: `claimTask` is the authority on readiness, reservations
 * and scope conflicts, so this command cannot drift from it. If git then fails, the
 * claim is released again and the task goes back to the queue.
 */
export function startWork(engine: Engine, taskId: number, opts: WorkOptions): WorkResult {
  const worktree = opts.worktree;
  const branch = opts.branch.trim();
  const from = opts.from.trim();
  if (!branch) throw new OpenTaskError('E_INVALID_INPUT', 'a worktree needs a branch name');
  if (!from) throw new OpenTaskError('E_INVALID_INPUT', 'say what the worktree starts from (--from)');
  if (existsSync(worktree)) {
    throw new OpenTaskError('E_INVALID_INPUT', `${worktree} already exists; choose another path with --path`);
  }
  if (git(opts.repoRoot, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).ok) {
    throw new OpenTaskError('E_INVALID_INPUT', `branch ${branch} already exists; choose another name with --branch`);
  }
  if (!git(opts.repoRoot, ['rev-parse', '--verify', '--quiet', `${from}^{commit}`]).ok) {
    throw new OpenTaskError('E_INVALID_INPUT', `${from} is not a git ref; choose another base with --from`);
  }

  const env = opts.as?.trim() ? { OPENTASK_AGENT: opts.as.trim() } : {};
  const actor: Actor = resolveAgentActor(env, worktree);

  const claimed = engine.claimTask(actor, taskId, { files: opts.files, worktree, leaseSec: opts.leaseSec });
  try {
    gitOrThrow(opts.repoRoot, ['worktree', 'add', '-b', branch, worktree, from], 'git worktree add failed');
  } catch (e) {
    // Do not leave a task locked while its worktree does not exist. The lazy reaper
    // would release it too, because the recorded path is missing; this is immediate.
    try {
      engine.releaseTask(actor, taskId);
    } catch {
      /* the missing worktree makes it reapable on the next claim */
    }
    throw e;
  }

  return {
    task: engine.getTask(taskId),
    claim: claimed.claim,
    worktree,
    branch,
    from,
    agent: actor.id,
    warnings: claimed.warnings,
  };
}
