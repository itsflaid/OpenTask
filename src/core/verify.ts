import { spawnSync } from 'node:child_process';

/** What the engine needs to know to run one verify command. */
export interface VerifyContext {
  taskId: number;
  cmd: string;
  cwd: string;
  timeoutMs: number;
}

/** What a runner returns. The default runner is below; tests can inject their own. */
export interface VerifyOutcome {
  exitCode: number | null;
  timedOut: boolean;
  durationMs: number;
  sha: string | null;
  tail: string;
}

export type VerifyRunner = (ctx: VerifyContext) => VerifyOutcome;

/** Keep the end of the output: that is where the failure is. */
export const MAX_TAIL = 2000;

export function clipTail(output: string): string {
  const text = output.replace(/\r\n/g, '\n').trimEnd();
  return text.length > MAX_TAIL ? text.slice(text.length - MAX_TAIL) : text;
}

/** The commit the worktree is on, or null outside git. */
export function gitSha(cwd: string): string | null {
  const r = spawnSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8' });
  if (r.status !== 0) return null;
  return (r.stdout ?? '').trim() || null;
}

/**
 * Run a verify command in the holder's worktree through the platform shell.
 * Synchronous on purpose: submit runs inside one short request, and the engine has no
 * background process. The caller must not hold a database transaction while this runs.
 */
export const defaultVerifyRunner: VerifyRunner = (ctx) => {
  const started = Date.now();
  const r = spawnSync(ctx.cmd, {
    cwd: ctx.cwd,
    shell: true,
    encoding: 'utf8',
    timeout: ctx.timeoutMs,
    maxBuffer: 4 * 1024 * 1024,
  });
  const timedOut = (r.error as NodeJS.ErrnoException | undefined)?.code === 'ETIMEDOUT';
  const output = `${r.stdout ?? ''}${r.stderr ?? ''}`;
  return {
    exitCode: r.status ?? null,
    timedOut,
    durationMs: Date.now() - started,
    sha: gitSha(ctx.cwd),
    tail: clipTail(output),
  };
};
