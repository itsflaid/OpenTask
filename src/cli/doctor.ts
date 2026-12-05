import { spawnSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { LATEST_SCHEMA_VERSION } from '../db/open.js';
import { openRaw } from '../db/sqlite.js';
import { locate, type Location } from '../shared/paths.js';
import { getSymbols, type Display } from '../theme/symbols.js';
import { fmtDuration, makeStyle, ref, type Style } from './format.js';
import { resolveAgentActor } from './identity.js';
import { checkBranch } from './gitrules.js';
import { HOOK_MARKER, MSG_HOOK_MARKER } from './hook.js';
import { SKILL_DIRS } from './init.js';
import { VERSION } from '../version.js';

const MIN_NODE = { major: 22, minor: 13 };

export type CheckStatus = 'ok' | 'warn' | 'fail' | 'skip';

export interface DoctorCheck {
  name: string;
  status: CheckStatus;
  detail: string;
  /** What to do about it. Only printed for warn and fail. */
  hint?: string;
}

export interface ActiveClaim {
  agentId: string;
  taskId: number;
  leaseExpiresAt: number;
  worktree: string | null;
  worktreeMissing: boolean;
}

export interface DoctorReport {
  ok: boolean;
  version: string;
  node: string;
  database: { path: string; mode: Location['mode']; exists: boolean };
  gitCommonDir: string | null;
  schema: { current: number | null; latest: number };
  skills: { claude: string[]; agents: string[] };
  identity: { name: string; source: 'env' | 'as' | 'derived' };
  board: { tasks: number | null; claims: ActiveClaim[] };
  checks: DoctorCheck[];
}

function nodeTooOld(version: string): boolean {
  const [major = 0, minor = 0] = version.split('.').map((n) => Number.parseInt(n, 10) || 0);
  return major < MIN_NODE.major || (major === MIN_NODE.major && minor < MIN_NODE.minor);
}

/** Skill folders are per worktree, so an agent in a fresh worktree may see none. */
function readSkillDir(root: string, rel: string): string[] | null {
  const dir = path.join(root, rel);
  if (!existsSync(dir)) return null;
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(path.join(dir, e.name, 'SKILL.md')))
      .map((e) => e.name)
      .sort();
  } catch {
    return null;
  }
}

interface ClaimRow {
  task_id: number;
  agent_id: string;
  lease_expires_at: number;
  worktree: string | null;
}

/** Read-only look at the board: no migrate, no claim, no touch. */
function readBoard(dbPath: string): { schema: number; tasks: number; claims: ActiveClaim[] } {
  const db = openRaw(dbPath);
  try {
    db.exec('PRAGMA busy_timeout = 2000');
    const row = db.prepare('PRAGMA user_version').get() as unknown as { user_version: number };
    const schema = row.user_version;

    let tasks = 0;
    let claims: ActiveClaim[] = [];
    try {
      const count = db.prepare('SELECT COUNT(*) AS n FROM task').get() as unknown as { n: number };
      tasks = count.n;
      const rows = db
        .prepare(
          'SELECT task_id, agent_id, lease_expires_at, worktree FROM claim WHERE released_at IS NULL ORDER BY task_id',
        )
        .all() as unknown as ClaimRow[];
      claims = rows.map((r) => ({
        agentId: r.agent_id,
        taskId: r.task_id,
        leaseExpiresAt: r.lease_expires_at,
        worktree: r.worktree,
        worktreeMissing: r.worktree !== null && !existsSync(r.worktree),
      }));
    } catch {
      /* an older or empty schema has no tables to count yet */
    }

    return { schema, tasks, claims };
  } finally {
    db.close();
  }
}

function gitOut(cwd: string, args: string[]): string | null {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8' });
  return r.status === 0 ? (r.stdout ?? '').trim() : null;
}

/** Git identity, commit hooks and branch name: what the agent git rules (ADR 0015) depend on. */
function gitChecks(root: string, agent: string | undefined): DoctorCheck[] {
  const checks: DoctorCheck[] = [];
  const name = gitOut(root, ['config', 'user.name']);
  const email = gitOut(root, ['config', 'user.email']);
  const localName = gitOut(root, ['config', '--local', '--get', 'user.name']);
  const localEmail = gitOut(root, ['config', '--local', '--get', 'user.email']);
  const globalName = gitOut(root, ['config', '--global', '--get', 'user.name']);
  const globalEmail = gitOut(root, ['config', '--global', '--get', 'user.email']);
  if (!name || !email) {
    checks.push({
      name: 'git identity',
      status: 'warn',
      detail: 'git user.name or user.email is not set',
      hint: 'git config --global user.name "Your Name" && git config --global user.email you@example.com',
    });
  } else if ((localName && globalName && localName !== globalName) || (localEmail && globalEmail && localEmail !== globalEmail)) {
    checks.push({
      name: 'git identity',
      status: 'warn',
      detail: `this repository overrides your global identity (${localName ?? name} <${localEmail ?? email}>)`,
      hint: 'agents must commit with your global git config; remove the override: git config --local --unset user.name; git config --local --unset user.email',
    });
  } else {
    checks.push({ name: 'git identity', status: 'ok', detail: `${name} <${email}>${globalName ? '' : ' (repository config, no global identity)'}` });
  }

  const hooksPath = gitOut(root, ['rev-parse', '--git-path', 'hooks']);
  const dir = hooksPath ? path.resolve(root, hooksPath) : null;
  const has = (file: string, marker: string): boolean => {
    try {
      return dir !== null && readFileSync(path.join(dir, file), 'utf8').includes(marker);
    } catch {
      return false;
    }
  };
  const installed = [has('pre-commit', HOOK_MARKER) ? 'pre-commit' : null, has('commit-msg', MSG_HOOK_MARKER) ? 'commit-msg' : null].filter((x): x is string => x !== null);
  checks.push(
    installed.length === 2
      ? { name: 'git hooks', status: 'ok', detail: 'pre-commit and commit-msg' }
      : {
          name: 'git hooks',
          status: 'skip',
          detail: installed.length === 0 ? 'not installed (optional)' : `only ${installed[0]} is installed (optional)`,
          hint: 'opentask hook install: keeps agent commits inside their scope and free of task ids and agent names',
        },
  );

  const branch = gitOut(root, ['rev-parse', '--abbrev-ref', 'HEAD']);
  if (branch && branch !== 'HEAD') {
    const problems = checkBranch(branch, agent);
    checks.push(
      problems.length === 0
        ? { name: 'branch', status: 'ok', detail: branch }
        : { name: 'branch', status: 'warn', detail: `${branch}: ${problems.join('; ')}`, hint: 'rename it: git branch -m feat/<plain-name>' },
    );
  }
  return checks;
}

function modeLabel(mode: Location['mode']): string {
  return mode === 'git' ? 'shared via the git common dir' : mode === 'env' ? 'from OPENTASK_DB' : 'local to this directory';
}

/** Skill folders are documented as repo-relative POSIX paths, also on Windows. */
function posix(rel: string): string {
  return rel.replace(/\\/g, '/');
}

/**
 * Inspect the environment and the board without changing either.
 * Returns a report; the caller decides the exit code and the output format.
 */
export function runDoctor(cwd: string = process.cwd(), opts: { env?: NodeJS.ProcessEnv; as?: string } = {}): DoctorReport {
  const baseEnv = opts.env ?? process.env;
  const env = opts.as ? { ...baseEnv, OPENTASK_AGENT: opts.as } : baseEnv;
  const loc = locate(cwd, env);
  const checks: DoctorCheck[] = [];

  // Node
  const node = process.versions.node;
  const old = nodeTooOld(node);
  checks.push({
    name: 'node',
    status: old ? 'fail' : 'ok',
    detail: old ? `${node} (needs >= ${MIN_NODE.major}.${MIN_NODE.minor})` : node,
    hint: old ? `install Node >= ${MIN_NODE.major}.${MIN_NODE.minor}` : undefined,
  });

  // Database location
  const exists = existsSync(loc.dbPath);
  checks.push({
    name: 'database',
    status: exists ? 'ok' : 'fail',
    detail: `${loc.dbPath} (${modeLabel(loc.mode)})`,
    hint: exists ? undefined : `run "opentask init" in ${loc.worktreeRoot}`,
  });

  // Git common dir
  const gitCommonDir = loc.mode === 'git' ? path.dirname(path.dirname(loc.dbPath)) : null;
  if (loc.mode === 'git') {
    checks.push({ name: 'git', status: 'ok', detail: gitCommonDir ?? loc.dbPath });
  } else if (loc.mode === 'env') {
    checks.push({
      name: 'git',
      status: 'warn',
      detail: 'OPENTASK_DB replaces the shared board',
      hint: 'unset OPENTASK_DB to share one board across all worktrees',
    });
  } else {
    checks.push({
      name: 'git',
      status: 'warn',
      detail: 'not inside a git repository',
      hint: 'run from a git repo so every worktree shares one board',
    });
  }

  // Schema + board contents
  let schemaCurrent: number | null = null;
  let tasks: number | null = null;
  let claims: ActiveClaim[] = [];
  let dbError: string | null = null;
  if (exists) {
    try {
      const board = readBoard(loc.dbPath);
      schemaCurrent = board.schema;
      tasks = board.tasks;
      claims = board.claims;
    } catch (e) {
      dbError = e instanceof Error ? e.message : String(e);
    }
  }

  if (!exists) {
    checks.push({ name: 'schema', status: 'skip', detail: 'no database to inspect' });
  } else if (dbError) {
    checks.push({ name: 'schema', status: 'fail', detail: `cannot read the database: ${dbError}`, hint: 'check file permissions' });
  } else if (schemaCurrent !== null && schemaCurrent > LATEST_SCHEMA_VERSION) {
    checks.push({
      name: 'schema',
      status: 'fail',
      detail: `v${schemaCurrent}, but this opentask understands up to v${LATEST_SCHEMA_VERSION}`,
      hint: 'upgrade opentask (npm install -g opentask@latest)',
    });
  } else if (schemaCurrent === LATEST_SCHEMA_VERSION) {
    checks.push({ name: 'schema', status: 'ok', detail: `v${schemaCurrent} (latest v${LATEST_SCHEMA_VERSION})` });
  } else {
    checks.push({
      name: 'schema',
      status: 'warn',
      detail: `v${schemaCurrent ?? 0}, latest is v${LATEST_SCHEMA_VERSION}`,
      hint: 'run any opentask command (or "opentask init") to migrate',
    });
  }

  // Skills
  const claudeSkills = readSkillDir(loc.worktreeRoot, SKILL_DIRS.claude);
  const agentsSkills = readSkillDir(loc.worktreeRoot, SKILL_DIRS.agents);
  const missingDirs = [
    claudeSkills === null ? posix(SKILL_DIRS.claude) : null,
    agentsSkills === null ? posix(SKILL_DIRS.agents) : null,
  ].filter((d): d is string => d !== null);
  const skillCounts = `${posix(SKILL_DIRS.claude)} ${claudeSkills?.length ?? 0} · ${posix(SKILL_DIRS.agents)} ${agentsSkills?.length ?? 0}`;
  checks.push(
    missingDirs.length === 0
      ? { name: 'skills', status: 'ok', detail: skillCounts }
      : {
          name: 'skills',
          status: 'fail',
          detail: `missing ${missingDirs.join(' and ')}`,
          hint: 'run "opentask init" (or add --skills-target to choose a folder)',
        },
  );

  // Identity
  const named = baseEnv.OPENTASK_AGENT?.trim();
  const source: DoctorReport['identity']['source'] = opts.as ? 'as' : named ? 'env' : 'derived';
  const actor = resolveAgentActor(env, loc.worktreeRoot);
  checks.push({
    name: 'identity',
    status: 'ok',
    detail:
      source === 'derived'
        ? `${actor.id} (derived; two agents in this worktree would collide)`
        : `${actor.id} (${source === 'as' ? '--as' : 'OPENTASK_AGENT'})`,
  });

  // Git conventions for agents
  if (loc.mode === 'git') checks.push(...gitChecks(loc.worktreeRoot, named || undefined));

  // Active agents
  const now = Math.floor(Date.now() / 1000);
  const expired = claims.filter((c) => c.leaseExpiresAt <= now);
  const gone = claims.filter((c) => c.worktreeMissing);
  const held = claims
    .map((c) => `${c.agentId} holds ${ref(c.taskId)} (${c.leaseExpiresAt <= now ? 'lease expired' : `${fmtDuration(c.leaseExpiresAt - now)} left`})`)
    .join(' · ');
  checks.push({
    name: 'agents',
    status: expired.length > 0 || gone.length > 0 ? 'warn' : 'ok',
    detail: claims.length === 0 ? `${tasks ?? 0} tasks, no active claims` : `${tasks ?? 0} tasks · ${held}`,
    hint:
      expired.length > 0
        ? 'an expired claim is returned to the queue on the next claim'
        : gone.length > 0
          ? 'a claim points at a worktree that no longer exists; release it with "opentask release <id>"'
          : undefined,
  });

  return {
    ok: checks.every((c) => c.status !== 'fail'),
    version: VERSION,
    node,
    database: { path: loc.dbPath, mode: loc.mode, exists },
    gitCommonDir,
    schema: { current: schemaCurrent, latest: LATEST_SCHEMA_VERSION },
    skills: { claude: claudeSkills ?? [], agents: agentsSkills ?? [] },
    identity: { name: actor.id, source },
    board: { tasks, claims },
    checks,
  };
}

const SYMBOL: Record<CheckStatus, Display> = {
  ok: 'done',
  warn: 'review',
  fail: 'cancelled',
  skip: 'draft',
};

/** Human-readable report. Honours NO_COLOR and OPENTASK_ASCII through the shared theme. */
export function renderDoctor(report: DoctorReport, st: Style = makeStyle()): string {
  const S = getSymbols();
  const lines = [`${st.accent(`${S.status.ready} OpenTask doctor`)}  ${st.muted(`v${report.version}`)}`, ''];
  const width = Math.max(...report.checks.map((c) => c.name.length)) + 2;

  for (const check of report.checks) {
    const glyph = S.status[SYMBOL[check.status]];
    const symbol = check.status === 'ok' ? st.ok(glyph) : check.status === 'warn' ? st.warn(glyph) : check.status === 'fail' ? st.err(glyph) : st.muted(glyph);
    const detail = check.status === 'warn' ? st.warn(check.detail) : check.status === 'fail' ? st.err(check.detail) : check.status === 'skip' ? st.muted(check.detail) : check.detail;
    lines.push(`  ${symbol} ${st.fg(check.name.padEnd(width))}${detail}`);
    if (check.hint && check.status !== 'ok') lines.push(`  ${' '.repeat(width + 2)}${st.muted(`fix: ${check.hint}`)}`);
  }

  const failed = report.checks.filter((c) => c.status === 'fail').length;
  const warned = report.checks.filter((c) => c.status === 'warn').length;
  const summary =
    failed > 0
      ? `${st.err(S.status.cancelled)} ${failed} ${failed === 1 ? 'check' : 'checks'} failed${warned ? `, ${warned} ${warned === 1 ? 'warning' : 'warnings'}` : ''}.`
      : warned > 0
        ? `${st.warn('!')} ${warned} ${warned === 1 ? 'warning' : 'warnings'}, no failures.`
        : `${st.ok(S.status.done)} All checks passed.`;
  lines.push('', summary);
  return lines.join('\n');
}
