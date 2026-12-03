import { execFileSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { Actor, Engine } from '../core/index.js';
import { OpenTaskError } from '../shared/errors.js';
import { matchesScope } from '../shared/glob.js';

/** Marks a hook we installed, so we never overwrite someone else's. */
export const HOOK_MARKER = '# opentask pre-commit hook';

const SCRIPT = `#!/bin/sh
${HOOK_MARKER}
# Reject commits touching files outside the agent's claim scope. Uninstall: delete this file.
exec opentask hook check
`;

export interface HookCheck {
  ok: boolean;
  /** Staged files, repo-relative. */
  files: string[];
  /** Claim scope patterns that applied. */
  scopes: string[];
  /** Staged files no active claim covers. */
  offenders: string[];
  message?: string;
}

function stagedFiles(cwd: string): string[] {
  let out = '';
  try {
    out = execFileSync('git', ['diff', '--cached', '--name-only', '-z'], { cwd, encoding: 'utf8' });
  } catch {
    return [];
  }
  return out
    .split('\0')
    .map((s) => s.trim().replace(/\\/g, '/'))
    .filter(Boolean);
}

/** A human commits freely; an agent may only commit inside its own claim scope. */
export function checkHook(engine: Engine, actor: Actor, worktreeRoot: string): HookCheck {
  const files = stagedFiles(worktreeRoot);
  const scopes: string[] = [];
  if (actor.kind === 'agent') {
    for (const held of engine.heldBy(actor.id)) {
      for (const pattern of held.claim?.scope ?? []) scopes.push(pattern);
    }
  }
  const base = { files, scopes };
  if (files.length === 0) return { ...base, ok: true, offenders: [] };

  if (actor.kind === 'agent' && scopes.length === 0) {
    return {
      ...base,
      ok: false,
      offenders: files,
      message: 'no active claim in this worktree; claim a task first (opentask agent claim <id> --files ...)',
    };
  }
  if (actor.kind !== 'agent') return { ...base, ok: true, offenders: [] };

  const offenders = files.filter((file) => !scopes.some((pattern) => matchesScope(file, pattern)));
  return {
    ...base,
    ok: offenders.length === 0,
    offenders,
    ...(offenders.length
      ? { message: `staged files are outside your claim scope (${scopes.join(' ')}): ${offenders.join(' ')}` }
      : {}),
  };
}

function hooksDir(worktreeRoot: string): string {
  try {
    const p = execFileSync('git', ['rev-parse', '--git-path', 'hooks'], { cwd: worktreeRoot, encoding: 'utf8' }).trim();
    return path.resolve(worktreeRoot, p);
  } catch {
    return path.join(worktreeRoot, '.git', 'hooks');
  }
}

export function installHook(worktreeRoot: string, force = false): string {
  const dir = hooksDir(worktreeRoot);
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'pre-commit');
  if (existsSync(file) && !force) {
    const current = readFileSync(file, 'utf8');
    if (!current.includes(HOOK_MARKER)) {
      throw new OpenTaskError(
        'E_INVALID_INPUT',
        `a pre-commit hook already exists at ${file}; merge it yourself or pass --force to overwrite`,
      );
    }
  }
  writeFileSync(file, SCRIPT, 'utf8');
  try {
    chmodSync(file, 0o755);
  } catch {
    /* Windows does not need the bit; git-bash checks content */
  }
  return file;
}
