#!/usr/bin/env node
import { Command } from 'commander';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { openDb } from '../db/open.js';
import { Engine, HUMAN, type Actor, type Evidence, type ReviewPolicy, type TaskView } from './runtime.js';
import { gateHuman } from './guard.js';
import { resolveAgentActor } from './identity.js';
import { installSkills, upsertAgentsBlock, type SkillsTarget } from './init.js';
import { startMcpServer } from '../mcp/index.js';
import { locate } from '../shared/paths.js';
import { OpenTaskError } from '../shared/errors.js';
import { VERSION } from '../version.js';
import { renderDoctor, runDoctor } from './doctor.js';
import { parseWhen } from './when.js';
import { startWork, uniqueBranch } from './work.js';
import { checkHook, checkMessageFile, installHook, installMessageHook } from './hook.js';
import { branchFromTitle } from './gitrules.js';
import { exportPlan, parsePlan, type PlanTask } from './markdown.js';
import {
  displayOf,
  fmtClock,
  makeStyle,
  ref,
  renderBar,
  renderEvents,
  renderEvidence,
  renderHistory,
  renderTask,
  renderTaskLine,
  renderTree,
} from './format.js';

interface Ctx {
  engine: Engine;
  actor: Actor;
  json: boolean;
  worktreeRoot: string;
  mode: 'env' | 'git' | 'local';
  now: number;
}

type Global = { json?: boolean; as?: string };

function parseId(raw: string): number {
  const m = /^(?:ot-)?(\d+)$/i.exec(raw.trim());
  if (!m) throw new OpenTaskError('E_INVALID_INPUT', `"${raw}" is not a task id (use 12 or OT-12)`);
  return Number(m[1]);
}

function parseDuration(raw: string): number {
  const m = /^(\d+)\s*(s|m|h)?$/i.exec(raw.trim());
  if (!m) throw new OpenTaskError('E_INVALID_INPUT', `"${raw}" is not a duration (use 90s, 30m or 2h)`);
  const n = Number(m[1]);
  const unit = (m[2] ?? 'm').toLowerCase();
  return unit === 'h' ? n * 3600 : unit === 'm' ? n * 60 : n;
}

function context(cmd: Command, who: 'human' | 'agent'): Ctx {
  const opts = cmd.optsWithGlobals<Global>();
  const loc = locate(process.cwd());
  const db = openDb(loc.dbPath);
  const engine = new Engine(db);
  const env = opts.as ? { ...process.env, OPENTASK_AGENT: opts.as } : process.env;
  const actor = who === 'human' ? HUMAN : resolveAgentActor(env, loc.worktreeRoot);
  return { engine, actor, json: Boolean(opts.json), worktreeRoot: loc.worktreeRoot, mode: loc.mode, now: engine.clock.now() };
}

function emit(ctx: Ctx, data: unknown, text: () => string): void {
  console.log(ctx.json ? JSON.stringify(data, null, 2) : text());
}

function fail(e: unknown, json: boolean): never {
  const st = makeStyle();
  if (e instanceof OpenTaskError) {
    if (json) console.error(JSON.stringify({ error: e.toJSON() }, null, 2));
    else {
      console.error(`${st.err('✗')} ${e.message}  ${st.muted(e.code)}`);
      if (e.code === 'E_SCOPE_CONFLICT' && Array.isArray(e.details?.conflicts)) {
        for (const c of e.details.conflicts as Array<{ taskId: number; heldBy: string; theirs: string; mine: string }>) {
          console.error(`  ${st.muted(ref(c.taskId))} ${c.heldBy} holds ${c.theirs} (you asked for ${c.mine})`);
        }
      }
      if (e.code === 'E_VERIFY_FAILED' && e.details?.evidence) {
        const evidence = e.details.evidence as Evidence;
        for (const line of renderEvidence(evidence, st)) console.error(`  ${line}`);
        console.error(`  ${st.muted('fix the failure, run it yourself, then submit again. Or submit --no-verify to record it as skipped.')}`);
      }
    }
    process.exit(e.code === 'E_INTERNAL' ? 2 : 1);
  }
  console.error(e instanceof Error ? e.stack ?? e.message : String(e));
  process.exit(2);
}

/** Wrap an action: build the context, run it, turn engine errors into a clean message and exit code. */
function act<A extends unknown[]>(who: 'human' | 'agent', fn: (ctx: Ctx, ...args: A) => void, guard = false) {
  return (...raw: unknown[]): void => {
    const cmd = raw[raw.length - 1] as Command;
    const json = Boolean(cmd.optsWithGlobals<Global>().json);
    try {
      if (guard) gateHuman();
      const ctx = context(cmd, who);
      fn(ctx, ...(raw.slice(0, -1) as A));
    } catch (e) {
      fail(e, json);
    }
  };
}

const collect = (v: string, prev: string[] = []): string[] => [...prev, v];

function addDeps(ctx: Ctx, id: number, deps: string[] | undefined): void {
  for (const d of deps ?? []) ctx.engine.addDependency(ctx.actor, id, parseId(d));
}

function readyText(ctx: Ctx, ready: TaskView[]): string {
  const st = makeStyle();
  if (ready.length === 0) return st.muted('Nothing is ready. Everything is claimed, blocked or waiting on something else.');
  return ready.map((v) => renderTaskLine(v, ctx.now, st)).join('\n');
}

const program = new Command();
program
  .name('opentask')
  .description('A local-first coordination board for multiple AI coding agents.')
  .version(VERSION)
  .option('--json', 'machine-readable output')
  .showHelpAfterError();

// ------------------------------------------------------------------ human surface

program
  .command('init')
  .description('Set up OpenTask in this repo: database, AGENTS.md block, agent skills')
  .option('--no-agents-md', 'do not touch AGENTS.md')
  .option('--no-skills', 'do not install agent skills')
  .option('--skills-target <target>', 'claude (.claude/skills), agents (.agents/skills) or both', 'both')
  .option('--force', 'overwrite skills that are already installed')
  .action(
    act('human', (ctx, o: { agentsMd: boolean; skills: boolean; skillsTarget: string; force?: boolean }) => {
      if (!['claude', 'agents', 'both'].includes(o.skillsTarget)) {
        throw new OpenTaskError('E_INVALID_INPUT', '--skills-target must be claude, agents or both');
      }
      const st = makeStyle();
      const loc = locate(process.cwd());
      const result: Record<string, unknown> = { database: loc.dbPath, mode: loc.mode };
      if (o.agentsMd) result.agentsMd = upsertAgentsBlock(path.join(loc.worktreeRoot, 'AGENTS.md'));
      if (o.skills) result.skills = installSkills(loc.worktreeRoot, { force: o.force, target: o.skillsTarget as SkillsTarget });
      emit(ctx, result, () => {
        const lines = [`${st.ok('✓')} database  ${st.dim(loc.dbPath)}`];
        if (result.agentsMd) lines.push(`${st.ok('✓')} AGENTS.md  ${st.dim(String(result.agentsMd))}`);
        const sk = result.skills as { installed: string[]; skipped: string[]; dirs: string[] } | undefined;
        if (sk) lines.push(`${st.ok('✓')} skills     ${st.dim(`${sk.installed.length} installed, ${sk.skipped.length} kept in ${sk.dirs.join(' and ')}`)}`);
        lines.push('', st.muted('Next: opentask add "First task" --files "src/**"'));
        return lines.join('\n');
      });
    }, true),
  );

program
  .command('add <title...>')
  .description('Create a task')
  .option('-d, --desc <text>', 'description')
  .option('-p, --priority <0-3>', '0 urgent, 1 high, 2 normal, 3 low', '2')
  .option('--parent <id>', 'parent task')
  .option('--after <id>', 'depends on this task (repeatable)', collect)
  .option('--files <glob>', 'files this task will touch (repeatable)', collect)
  .option('--verify <cmd>', 'command that proves the task is done')
  .option('--for <agent>', 'reserve for an agent name or provider')
  .option('--accept <text>', 'acceptance criterion (repeatable)', collect)
  .option('--draft', 'create as a draft')
  .option('--review <who>', 'who decides when it is submitted: human (default), peer (another agent) or self (a self-review, then you)')
  .action(
    act('human', (ctx, title: string[], o: Record<string, unknown>) => {
      const task = ctx.engine.createTask(ctx.actor, {
        title: title.join(' '),
        description: o.desc as string | undefined,
        priority: Number(o.priority),
        parentId: o.parent ? parseId(o.parent as string) : undefined,
        files: o.files as string[] | undefined,
        verifyCmd: o.verify as string | undefined,
        assigneeHint: o.for as string | undefined,
        draft: Boolean(o.draft),
        reviewPolicy: o.review as ReviewPolicy | undefined,
        contract: { acceptance: (o.accept as string[] | undefined) ?? [] },
      });
      addDeps(ctx, task.id, o.after as string[] | undefined);
      const fresh = ctx.engine.getTask(task.id);
      emit(ctx, fresh, () => `${makeStyle().ok('✓')} ${renderTaskLine(fresh, ctx.now)}`);
    }),
  );

program
  .command('list')
  .alias('status')
  .description('Show the task tree and a summary')
  .option('--all', 'include done and cancelled')
  .action(
    act('human', (ctx, o: { all?: boolean }) => {
      ctx.engine.reapExpired();
      const st = makeStyle();
      const all = ctx.engine.listTasks();
      const views = o.all ? all : all.filter((v) => v.effectiveStatus !== 'cancelled' && !(v.effectiveStatus === 'done' && v.parentId === null));
      const sum = ctx.engine.summary();
      emit(ctx, { summary: sum, tasks: views }, () => {
        if (all.length === 0) return st.muted('No tasks yet. Try: opentask add "My first task"');
        const done = sum.byStatus.done ?? 0;
        const head = `${st.accent('◆ OpenTask')}  ${renderBar(done, sum.total)} ${st.dim(`${done}/${sum.total} done`)}  ${st.muted(`${sum.ready} ready · ${sum.activeAgents} ${sum.activeAgents === 1 ? 'agent' : 'agents'}`)}${sum.stale ? '  ' + st.warn(`${sum.stale} stale`) : ''}`;
        return `${head}\n\n${renderTree(views, ctx.now, st)}`;
      });
    }),
  );

program
  .command('show <id>')
  .description('Show one task with its contract and recent events')
  .action(
    act('human', (ctx, id: string) => {
      const v = ctx.engine.getTask(parseId(id));
      const ev = ctx.engine.events({ taskId: v.id, limit: 8 }).reverse();
      emit(ctx, { task: v, events: ev }, () => renderTask(v, ev, ctx.now));
    }),
  );

program
  .command('ready')
  .description('List tasks an agent may take right now')
  .action(act('human', (ctx) => {
    const r = ctx.engine.readyTasks();
    emit(ctx, r, () => readyText(ctx, r));
  }));

program
  .command('edit <id>')
  .description('Change a task')
  .option('--title <text>')
  .option('-d, --desc <text>')
  .option('-p, --priority <0-3>')
  .option('--parent <id>', 'move the task under a parent ("none" for top level)')
  .option('--files <glob>', 'replace the file scope (repeatable)', collect)
  .option('--verify <cmd>')
  .option('--for <agent>')
  .option('--review <who>', 'who decides when it is submitted: human, peer or self')
  .action(
    act('human', (ctx, id: string, o: Record<string, unknown>) => {
      const v = ctx.engine.updateTask(ctx.actor, parseId(id), {
        title: o.title as string | undefined,
        description: o.desc as string | undefined,
        priority: o.priority === undefined ? undefined : Number(o.priority),
        parentId: o.parent === undefined ? undefined : o.parent === 'none' ? null : parseId(o.parent as string),
        files: o.files as string[] | undefined,
        verifyCmd: o.verify as string | undefined,
        assigneeHint: o.for as string | undefined,
        reviewPolicy: o.review as ReviewPolicy | undefined,
      });
      emit(ctx, v, () => `${makeStyle().ok('✓')} ${renderTaskLine(v, ctx.now)}`);
    }),
  );

program
  .command('dep <action> <id> <other>')
  .description('Add or remove a dependency: "dep add 5 3" makes task 5 wait for task 3')
  .action(
    act('human', (ctx, action: string, id: string, other: string) => {
      if (action !== 'add' && action !== 'rm') throw new OpenTaskError('E_INVALID_INPUT', 'use "dep add" or "dep rm"');
      const v =
        action === 'add'
          ? ctx.engine.addDependency(ctx.actor, parseId(id), parseId(other))
          : ctx.engine.removeDependency(ctx.actor, parseId(id), parseId(other));
      emit(ctx, v, () => `${makeStyle().ok('✓')} ${renderTaskLine(v, ctx.now)}`);
    }),
  );

program
  .command('approve <id>')
  .description('Approve a draft so agents may take it')
  .option('-r, --recursive', 'approve its draft subtasks too')
  .action(
    act('human', (ctx, id: string, o: { recursive?: boolean }) => {
      const ids = ctx.engine.approveTask(ctx.actor, parseId(id), { recursive: o.recursive });
      emit(ctx, { approved: ids }, () => `${makeStyle().ok('✓')} approved ${ids.map(ref).join(' ')}`);
    }, true),
  );

program
  .command('review <id> <decision>')
  .description('Decide on a task in review: approve or reject')
  .option('-m, --message <text>', 'comment')
  .action(
    act('human', (ctx, id: string, decision: string, o: { message?: string }) => {
      if (decision !== 'approve' && decision !== 'reject') throw new OpenTaskError('E_INVALID_INPUT', 'decision must be approve or reject');
      const v = ctx.engine.reviewTask(ctx.actor, parseId(id), decision, o.message);
      emit(ctx, v, () => `${makeStyle().ok('✓')} ${decision === 'approve' ? 'approved' : 'sent back'}  ${renderTaskLine(v, ctx.now)}`);
    }, true),
  );

program
  .command('cancel <id>')
  .description('Cancel a task and its subtasks')
  .action(
    act('human', (ctx, id: string) => {
      const ids = ctx.engine.cancelTask(ctx.actor, parseId(id));
      emit(ctx, { cancelled: ids }, () => `${makeStyle().ok('✓')} cancelled ${ids.map(ref).join(' ')}`);
    }, true),
  );

program
  .command('reopen <id>')
  .description('Put a done or cancelled task back in the queue')
  .action(
    act('human', (ctx, id: string) => {
      const v = ctx.engine.reopenTask(ctx.actor, parseId(id));
      emit(ctx, v, () => `${makeStyle().ok('✓')} ${renderTaskLine(v, ctx.now)}`);
    }, true),
  );

program
  .command('unblock <id>')
  .description('Clear a blocker and return the task to the queue')
  .action(
    act('human', (ctx, id: string) => {
      const v = ctx.engine.unblockTask(ctx.actor, parseId(id));
      emit(ctx, v, () => `${makeStyle().ok('✓')} ${renderTaskLine(v, ctx.now)}`);
    }, true),
  );

program
  .command('release <id>')
  .description('Take a task back from whoever holds it')
  .option('-m, --message <text>', 'reason')
  .action(
    act('human', (ctx, id: string, o: { message?: string }) => {
      const v = ctx.engine.releaseTask(ctx.actor, parseId(id), { reason: o.message });
      emit(ctx, v, () => `${makeStyle().ok('✓')} released  ${renderTaskLine(v, ctx.now)}`);
    }, true),
  );

program
  .command('log')
  .description('Recent activity, newest last. Filters combine.')
  .option('-n, --limit <n>', 'how many events', '20')
  .option('--task <id>', 'only this task')
  .option('--agent <id>', 'only this agent (or "human")')
  .option('--since <when>', 'from 2h, 3d, today, yesterday or 2026-12-04')
  .option('--until <when>', 'up to the same kinds of time')
  .option('--type <prefix>', 'event type prefix, for example task.submitted or claim.')
  .action(
    act('human', (ctx, o: { limit: string; task?: string; agent?: string; since?: string; until?: string; type?: string }) => {
      const limit = Number(o.limit);
      if (!Number.isInteger(limit) || limit < 1) throw new OpenTaskError('E_INVALID_INPUT', `"${o.limit}" is not a number of events`);
      const ev = ctx.engine
        .events({
          limit,
          taskId: o.task ? parseId(o.task) : undefined,
          actor: o.agent?.trim() || undefined,
          type: o.type?.trim() || undefined,
          since: o.since ? parseWhen(o.since, ctx.now) : undefined,
          until: o.until ? parseWhen(o.until, ctx.now) : undefined,
        })
        .reverse();
      emit(ctx, ev, () => (ev.length ? renderEvents(ev) : makeStyle().muted('Nothing matches.')));
    }),
  );

program
  .command('history <id>')
  .description('Everything that happened to a task: who held it and for how long, and every event in order')
  .option('--tree', 'include its subtasks')
  .action(
    act('human', (ctx, id: string, o: { tree?: boolean }) => {
      const h = ctx.engine.history(parseId(id), { tree: Boolean(o.tree) });
      emit(ctx, h, () => renderHistory(h, ctx.now));
    }),
  );

program
  .command('agents')
  .description('Agents that have taken work')
  .action(
    act('human', (ctx) => {
      const st = makeStyle();
      const list = ctx.engine.agents();
      emit(ctx, list, () =>
        list.length
          ? list.map((a) => `${st.agent(a.id)('●')} ${st.agent(a.id)(a.id)}  ${st.dim(a.activeTasks.length ? a.activeTasks.map(ref).join(' ') : 'idle')}  ${st.muted(fmtClock(a.lastSeen))}`).join('\n')
          : st.muted('No agent has taken work yet.'),
      );
    }),
  );

program
  .command('reap')
  .description('Return expired leases and claims from deleted worktrees to the queue (expired leases also happen on every claim)')
  .action(
    act('human', (ctx) => {
      const r = ctx.engine.reapExpired();
      emit(ctx, r, () => (r.length ? r.map((x) => `${makeStyle().warn('↺')} ${ref(x.taskId)} from ${x.agentId}`).join('\n') : makeStyle().muted('Nothing expired.')));
    }),
  );

program
  .command('work <id>')
  .description('Create a worktree and branch for a task, claim it, and show how to start there')
  .option('--as <name>', 'agent name that will hold the claim (default: derived from the folder)')
  .option('--branch <name>', 'branch to create (default feat/<slug of the title>, with no task id or agent name)')
  .option('--path <dir>', 'worktree path (default a sibling of the current worktree)')
  .option('--from <ref>', 'commit, branch or tag to start from', 'HEAD')
  .option('--files <glob>', 'file or glob the claim will edit (repeatable); defaults to the contract scope', collect)
  .option('--lease <dur>', 'lease length, for example 30m (default 30m)')
  .action(
    act('human', (ctx, id: string, o: { as?: string; branch?: string; path?: string; from: string; files?: string[]; lease?: string }) => {
      const taskId = parseId(id);
      if (ctx.mode !== 'git') throw new OpenTaskError('E_INVALID_INPUT', 'opentask work needs a git repository; run it inside one');
      const fallback = path.join(path.dirname(ctx.worktreeRoot), `${path.basename(ctx.worktreeRoot)}-ot${taskId}`);
      const worktree = path.resolve(process.cwd(), o.path ?? fallback);
      const r = startWork(ctx.engine, taskId, {
        repoRoot: ctx.worktreeRoot,
        worktree,
        branch: o.branch ?? uniqueBranch(ctx.worktreeRoot, branchFromTitle(ctx.engine.getTask(taskId).title)),
        from: o.from,
        as: o.as,
        files: o.files,
        leaseSec: o.lease ? parseDuration(o.lease) : undefined,
      });
      emit(ctx, r, () => {
        const st = makeStyle();
        const lines = [
          `${st.ok('✓')} worktree  ${st.dim(r.worktree)}`,
          `${st.ok('✓')} branch    ${r.branch}  ${st.muted(`from ${r.from}`)}`,
          `${st.ok('✓')} claimed   ${renderTaskLine(r.task, ctx.now)}`,
        ];
        if (r.warnings.includes('no_file_scope')) lines.push(st.warn('  no file scope declared, so collisions cannot be detected. Pass --files.'));
        lines.push('', st.muted('Next:'), `  cd "${r.worktree}"`, `  launch your agent there with ${st.accent(`OPENTASK_AGENT=${r.agent}`)}`);
        return lines.join('\n');
      });
    }, true),
  );

function resolveRef(map: Map<string, number>, raw: string | undefined): number | undefined {
  if (!raw) return undefined;
  const m = /^(?:ot-)?(\d+)$/i.exec(raw.trim());
  return m ? map.get(`OT-${m[1]}`) : undefined;
}

/** Return the ref that closes a cycle in one of the plan's ref graphs, or null. */
function planCycle(plan: PlanTask[], edges: (t: PlanTask) => string[]): string | null {
  const byRef = new Map(plan.map((t) => [t.ref, t]));
  const state = new Map<string, 1 | 2>();
  const visit = (ref: string): string | null => {
    const seen = state.get(ref);
    if (seen === 1) return ref;
    if (seen === 2) return null;
    state.set(ref, 1);
    for (const target of edges(byRef.get(ref) as PlanTask)) {
      const m = /^(?:ot-)?(\d+)$/i.exec(target.trim());
      if (!m) continue;
      const key = `OT-${m[1]}`;
      if (!byRef.has(key)) continue;
      const found = visit(key);
      if (found) return found;
    }
    state.set(ref, 2);
    return null;
  };
  for (const task of plan) {
    const found = visit(task.ref);
    if (found) return found;
  }
  return null;
}

function handoffNote(t: PlanTask): string | null {
  const h = t.handoff;
  if (!h) return null;
  const parts: string[] = [];
  if (h.done) parts.push(`done: ${h.done}`);
  if (h.remaining) parts.push(`remaining: ${h.remaining}`);
  if (h.decisions?.length) parts.push(`decisions: ${h.decisions.join('; ')}`);
  if (h.watchOut) parts.push(`watch out: ${h.watchOut}`);
  if (h.files?.length) parts.push(`files: ${h.files.join(' ')}`);
  if (h.verify) parts.push(`verify: ${h.verify}`);
  if (h.branch) parts.push(`branch: ${h.branch}`);
  return parts.length ? `handoff imported from plan: ${parts.join(' | ')}` : null;
}

program
  .command('export [id]')
  .description('Write the plan, or one task with its subtasks, as markdown that opentask import can read')
  .option('-o, --out <file>', 'write to this file instead of stdout')
  .action(
    act('human', (ctx, id: string | undefined, o: { out?: string }) => {
      const rootId = id ? parseId(id) : undefined;
      if (rootId !== undefined) ctx.engine.getTask(rootId);
      const views = ctx.engine.listTasks();
      const markdown = exportPlan(views, rootId);
      if (o.out) {
        const file = path.resolve(process.cwd(), o.out);
        writeFileSync(file, markdown, 'utf8');
        emit(ctx, { file }, () => `${makeStyle().ok('✓')} exported  ${makeStyle().dim(file)}`);
      } else {
        process.stdout.write(markdown);
      }
    }),
  );

program
  .command('import <file>')
  .description('Create tasks from an exported plan. New tasks are drafts unless --approve is given.')
  .option('--approve', 'approve the imported tasks so agents may take them')
  .action(
    act('human', (ctx, file: string, o: { approve?: boolean }) => {
      const source = path.resolve(process.cwd(), file);
      let markdown: string;
      try {
        markdown = readFileSync(source, 'utf8');
      } catch {
        throw new OpenTaskError('E_INVALID_INPUT', `cannot read ${source}`);
      }
      const plan = parsePlan(markdown);
      if (plan.length === 0) throw new OpenTaskError('E_INVALID_INPUT', `no tasks found in ${source}; expected "## OT-1  Title" headers`);
      if (plan.some((t) => !t.title)) throw new OpenTaskError('E_INVALID_INPUT', 'every task in the plan needs a title');
      const refs = new Set<string>();
      for (const t of plan) {
        if (refs.has(t.ref)) throw new OpenTaskError('E_INVALID_INPUT', `${t.ref} appears more than once in ${source}`);
        refs.add(t.ref);
      }
      const parentCycle = planCycle(plan, (t) => (t.parent ? [t.parent] : []));
      if (parentCycle) throw new OpenTaskError('E_CYCLE', `the plan would make ${parentCycle} its own ancestor`);
      const needsCycle = planCycle(plan, (t) => t.needs);
      if (needsCycle) throw new OpenTaskError('E_CYCLE', `the plan has a dependency cycle through ${needsCycle}`);

      const map = new Map<string, number>();
      const created: Array<{ ref: string; id: number; title: string }> = [];
      for (const t of plan) {
        const v = ctx.engine.createTask(ctx.actor, {
          title: t.title,
          description: t.description,
          priority: Number.isInteger(t.priority) ? t.priority : 2,
          files: t.contract.files,
          verifyCmd: t.verify,
          assigneeHint: t.assignee,
          draft: !o.approve,
          contract: {
            objective: t.contract.objective,
            inputs: t.contract.inputs,
            outputs: t.contract.outputs,
            constraints: t.contract.constraints,
            interfaces: t.contract.interfaces,
            acceptance: t.contract.acceptance,
            notes: t.contract.notes,
          },
        });
        map.set(t.ref, v.id);
        created.push({ ref: t.ref, id: v.id, title: v.title });
      }

      const unresolved: Array<{ ref: string; target: string; kind: 'parent' | 'needs' }> = [];
      for (const t of plan) {
        const id = map.get(t.ref);
        if (id === undefined) continue;
        const parent = resolveRef(map, t.parent);
        if (t.parent && parent === undefined) unresolved.push({ ref: t.ref, target: t.parent, kind: 'parent' });
        if (parent !== undefined) ctx.engine.updateTask(ctx.actor, id, { parentId: parent });
        for (const need of t.needs) {
          const dep = resolveRef(map, need);
          if (dep === undefined) unresolved.push({ ref: t.ref, target: need, kind: 'needs' });
          else ctx.engine.addDependency(ctx.actor, id, dep);
        }
        const note = handoffNote(t);
        if (note) ctx.engine.addNote(ctx.actor, id, note);
      }

      const warnings = unresolved.map((u) => `${u.ref} refers to ${u.target} (${u.kind}), which is not in the file`);
      emit(ctx, { imported: created, unresolved, approved: Boolean(o.approve) }, () => {
        const st = makeStyle();
        const lines = [`${st.ok('✓')} imported ${created.length} ${created.length === 1 ? 'task' : 'tasks'} from ${st.dim(source)}${o.approve ? '' : st.muted(' (drafts)')}`];
        for (const c of created) lines.push(`  ${ref(c.id)}  ${c.title}`);
        for (const w of warnings) lines.push(st.warn(`  ${w}`));
        if (!o.approve) lines.push('', st.muted('Approve them with: opentask approve <id>'));
        return lines.join('\n');
      });
    }),
  );

program
  .command('doctor')
  .description('Diagnose the board: database location, schema, skills, identity and active agents')
  .action((_o: unknown, cmd: Command) => {
    const opts = cmd.optsWithGlobals<Global>();
    try {
      const report = runDoctor(process.cwd(), { as: opts.as });
      console.log(opts.json ? JSON.stringify(report, null, 2) : renderDoctor(report));
      if (!report.ok) process.exitCode = 1;
    } catch (e) {
      fail(e, Boolean(opts.json));
    }
  });

program
  .command('board')
  .description('Interactive terminal board: tasks, agents and activity, with the human actions')
  .option('--once', 'print one frame as plain text and exit (for screenshots, scripts and bug reports)')
  .option('--width <n>', 'columns for --once (default: this terminal, or 100)')
  .option('--height <n>', 'rows for --once (default: this terminal, or 32)')
  .action(async (o: { once?: boolean; width?: string; height?: string }, cmd: Command) => {
    const json = Boolean(cmd.optsWithGlobals<Global>().json);
    try {
      if (o.once) gateHuman(process.env, true);
      else {
        gateHuman();
        if (!process.stdout.isTTY) throw new OpenTaskError('E_FORBIDDEN', 'the board draws on a terminal; use "opentask board --once" to print one frame');
      }
      const ctx = context(cmd, 'human');
      const repo = path.basename(ctx.worktreeRoot);
      const tui = await import('../tui/index.js');
      if (o.once) {
        const size = (raw: string | undefined, fallback: number): number => {
          const n = raw === undefined ? fallback : Number(raw);
          if (!Number.isInteger(n) || n < 20 || n > 500) throw new OpenTaskError('E_INVALID_INPUT', `"${raw}" is not a usable size (20 to 500)`);
          return n;
        };
        console.log(await tui.renderBoardOnce({ engine: ctx.engine, repo, columns: size(o.width, process.stdout.columns || 100), rows: size(o.height, process.stdout.rows || 32) }));
      } else {
        await tui.startBoard({ engine: ctx.engine, repo });
      }
    } catch (e) {
      fail(e, json);
    }
  });

program
  .command('mcp')
  .description('Start the MCP server for agents (stdio; identity from OPENTASK_AGENT)')
  .action(async () => {
    await startMcpServer();
  });

// ------------------------------------------------------------------ git hook

const hook = program.command('hook').description('Optional git hooks: no commits outside your claim scope, no task id or agent name in agent commit messages');

hook
  .command('check')
  .description('Check staged files against your active claim scope (runs as the pre-commit hook). Always allowed for humans.')
  .action(
    act('human', (ctx) => {
      // The hook is invoked by git, not by an interactive agent. Identity comes from the environment.
      const named = process.env.OPENTASK_AGENT?.trim();
      const actor: Actor = named ? resolveAgentActor(process.env, ctx.worktreeRoot) : HUMAN;
      const r = checkHook(ctx.engine, actor, ctx.worktreeRoot);
      if (!r.ok) {
        throw new OpenTaskError('E_OUT_OF_SCOPE', r.message ?? 'staged files are outside your claim scope', {
          offenders: r.offenders,
          scopes: r.scopes,
          files: r.files,
        });
      }
      emit(ctx, r, () => {
        const st = makeStyle();
        if (r.files.length === 0) return `${st.ok('✓')} nothing staged`;
        return `${st.ok('✓')} ${r.files.length} staged file(s) inside scope`;
      });
    }),
  );

hook
  .command('message <file>')
  .description('Check a commit message file (runs as the commit-msg hook). Agents: no task id or agent name in the subject or the branch name. Always allowed for humans.')
  .action(
    act('human', (ctx, file: string) => {
      const named = process.env.OPENTASK_AGENT?.trim();
      const actor: Actor = named ? resolveAgentActor(process.env, ctx.worktreeRoot) : HUMAN;
      const r = checkMessageFile(actor, ctx.worktreeRoot, file);
      if (!r.ok) {
        const fix = [
          r.suggestion ? `use a plain subject: ${r.suggestion}` : '',
          r.trailers.length ? `and put this in the body instead: ${r.trailers.join(' | ')}` : '',
        ]
          .filter(Boolean)
          .join(' ');
        throw new OpenTaskError('E_INVALID_INPUT', `commit message rejected: ${r.problems.join('; ')}.${fix ? ' ' + fix + '.' : ''}`, {
          subject: r.subject,
          problems: r.problems,
          suggestion: r.suggestion,
          trailers: r.trailers,
        });
      }
      emit(ctx, r, () => `${makeStyle().ok('✓')} commit message ok`);
    }),
  );

hook
  .command('install')
  .description('Write the pre-commit and commit-msg hooks. Refuses to overwrite a hook it did not write.')
  .option('--force', 'overwrite existing hooks')
  .action(
    act('human', (ctx, o: { force?: boolean }) => {
      const files = [installHook(ctx.worktreeRoot, Boolean(o.force)), installMessageHook(ctx.worktreeRoot, Boolean(o.force))];
      emit(ctx, { file: files[0], files }, () => files.map((f) => `${makeStyle().ok('✓')} ${path.basename(f)} hook  ${makeStyle().dim(f)}`).join('\n'));
    }, true),
  );

// ------------------------------------------------------------------ agent surface

const agent = program
  .command('agent')
  .description('Commands for coding agents. Identity comes from OPENTASK_AGENT, or --as <name>.')
  .option('--as <name>', 'act as this agent name (use when OPENTASK_AGENT is not set in your shell)');

agent
  .command('whoami')
  .description('Print the identity this process will use')
  .action(act('agent', (ctx) => emit(ctx, ctx.actor, () => `${ctx.actor.id}  (${ctx.actor.provider})`)));

agent
  .command('ready')
  .description('Tasks you may take right now')
  .action(act('agent', (ctx) => {
    const r = ctx.engine.readyTasks();
    emit(ctx, r, () => readyText(ctx, r));
  }));

agent
  .command('mine')
  .description('Tasks you hold right now. Run this first after a restart or a context reset.')
  .action(
    act('agent', (ctx) => {
      const held = ctx.engine.heldBy(ctx.actor.id);
      emit(ctx, held, () =>
        held.length ? held.map((v) => renderTaskLine(v, ctx.now)).join('\n') : makeStyle().muted(`${ctx.actor.id} holds no tasks.`),
      );
    }),
  );

agent
  .command('show <id>')
  .description('Read a task: contract, scope, dependencies, recent events')
  .action(
    act('agent', (ctx, id: string) => {
      const v = ctx.engine.getTask(parseId(id));
      const ev = ctx.engine.events({ taskId: v.id, limit: 8 }).reverse();
      emit(ctx, { task: v, events: ev }, () => renderTask(v, ev, ctx.now));
    }),
  );

agent
  .command('claim <id>')
  .description('Take a task and declare the files you will edit')
  .option('--files <glob>', 'file or glob you will edit (repeatable); defaults to the contract scope', collect)
  .option('--lease <dur>', 'lease length, for example 30m (default 30m)')
  .action(
    act('agent', (ctx, id: string, o: { files?: string[]; lease?: string }) => {
      const r = ctx.engine.claimTask(ctx.actor, parseId(id), {
        files: o.files,
        leaseSec: o.lease ? parseDuration(o.lease) : undefined,
        worktree: ctx.worktreeRoot,
      });
      emit(ctx, r, () => {
        const st = makeStyle();
        const lines = [`${st.ok('✓')} claimed ${renderTaskLine(r.task, ctx.now)}`];
        if (r.previous) {
          lines.push(st.warn(`  taken over from ${r.previous.agentId} (${r.previous.reason ?? 'released'}).`));
        }
        if (r.handoff) {
          const h = r.handoff;
          lines.push(st.muted(`  handoff from ${h.agentId} (epoch ${h.epoch}):`));
          if (h.done) lines.push(st.muted(`    done      ${h.done}`));
          if (h.remaining) lines.push(st.muted(`    remaining ${h.remaining}`));
          if (h.verify) lines.push(st.muted(`    verify    ${h.verify}`));
          if (h.branch) lines.push(st.muted(`    branch    ${h.branch}`));
          if (h.decisions.length) lines.push(st.muted(`    decisions ${h.decisions.join('; ')}`));
          if (h.watchOut) lines.push(st.muted(`    watch out ${h.watchOut}`));
          lines.push(st.muted(`    full handoff: opentask agent show ${r.task.id}`));
        }
        if (r.contractDiff.length) {
          lines.push(st.warn(`  contract changed since ${r.previous?.agentId ?? 'the previous claim'}:`));
          for (const c of r.contractDiff) lines.push(st.warn(`    ${c.field}  ${c.detail}`));
        }
        if (r.warnings.includes('no_file_scope')) lines.push(st.warn('  no file scope declared, so collisions cannot be detected. Use --files.'));
        return lines.join('\n');
      });
    }),
  );

agent
  .command('note <id> <text...>')
  .description('Record progress. Also renews your lease.')
  .action(
    act('agent', (ctx, id: string, text: string[]) => {
      const r = ctx.engine.addNote(ctx.actor, parseId(id), text.join(' '));
      emit(ctx, r ?? { ok: true }, () => (r?.contractChanged ? makeStyle().warn('✓ noted. The contract changed since you last read it: run "opentask agent show".') : makeStyle().ok('✓ noted')));
    }),
  );

agent
  .command('handoff <id>')
  .description('Record the structured handoff for the task you hold: what is done, what is left, and the traps')
  .option('--done <text>', 'what is finished and where it lives')
  .option('--remaining <text>', 'what is left, in the order you would do it')
  .option('--decision <text>', 'a decision and why (repeatable)', collect)
  .option('--watch-out <text>', 'a trap the next agent should know (repeatable)', collect)
  .option('--files <path>', 'a file you changed or created (repeatable)', collect)
  .option('--verify <cmd>', 'the exact command that shows the current state')
  .option('--branch <name>', 'branch or stash you left the work on')
  .action(
    act(
      'agent',
      (
        ctx,
        id: string,
        o: { done?: string; remaining?: string; decision?: string[]; watchOut?: string[]; files?: string[]; verify?: string; branch?: string },
      ) => {
        const h = ctx.engine.setHandoff(ctx.actor, parseId(id), {
          done: o.done,
          remaining: o.remaining,
          decisions: o.decision,
          watchOut: o.watchOut?.join('\n'),
          files: o.files,
          verify: o.verify,
          branch: o.branch,
        });
        emit(ctx, h, () => `${makeStyle().ok('✓')} handoff recorded  ${ref(h.taskId)}  epoch ${h.epoch}`);
      },
    ),
  );

agent
  .command('release <id>')
  .description('Give the task back. Say what state the work is in.')
  .option('-m, --message <text>', 'state of the work, for whoever takes it next')
  .action(
    act('agent', (ctx, id: string, o: { message?: string }) => {
      const tid = parseId(id);
      if (o.message) ctx.engine.addNote(ctx.actor, tid, `handoff: ${o.message}`);
      const v = ctx.engine.releaseTask(ctx.actor, tid, { reason: o.message });
      emit(ctx, v, () => `${makeStyle().ok('✓')} released  ${renderTaskLine(v, ctx.now)}`);
    }),
  );

agent
  .command('block <id>')
  .description('Report a blocker. The task leaves the queue until a human unblocks it.')
  .requiredOption('-m, --message <text>', 'what is blocking you')
  .action(
    act('agent', (ctx, id: string, o: { message: string }) => {
      const v = ctx.engine.blockTask(ctx.actor, parseId(id), o.message);
      emit(ctx, v, () => `${makeStyle().ok('✓')} blocked  ${renderTaskLine(v, ctx.now)}`);
    }),
  );

agent
  .command('submit <id>')
  .description('Hand the work over for human review. Runs the verify command first; a failure blocks submit.')
  .option('-m, --message <text>', 'summary and evidence')
  .option('--with-deps', 'also run the verify command of direct dependencies that are done')
  .option('--no-verify', 'do not run the verify command; record it as skipped')
  .option('--self-review <text>', 'what you checked against each acceptance criterion (required when the task asks for a self-review)')
  .action(
    act('agent', (ctx, id: string, o: { message?: string; withDeps?: boolean; verify?: boolean; selfReview?: string }) => {
      const v = ctx.engine.submitTask(ctx.actor, parseId(id), {
        summary: o.message,
        selfReview: o.selfReview,
        withDeps: o.withDeps,
        verify: o.verify,
      });
      emit(ctx, v, () => {
        const st = makeStyle();
        const lines = [`${st.ok('✓')} submitted  ${renderTaskLine(v, ctx.now)}`];
        if (v.evidence) lines.push(...renderEvidence(v.evidence, st, v.id).map((l) => `  ${l}`));
        return lines.join('\n');
      });
    }),
  );

agent
  .command('reviews')
  .description('Work submitted by other agents that you may review (tasks whose review policy is peer)')
  .action(
    act('agent', (ctx) => {
      const q = ctx.engine.reviewQueue(ctx.actor);
      emit(ctx, q, () => {
        const st = makeStyle();
        if (q.length === 0) return st.muted('Nothing for you to review.');
        return q
          .map((v) => {
            const out = [`${renderTaskLine(v, ctx.now)}`];
            const by = v.review.author ? `by ${v.review.author}` : '';
            const checks = v.evidence ? `checks ${v.evidence.status}` : 'no checks';
            const branch = v.handoff?.branch ? `branch ${v.handoff.branch}` : '';
            out.push(`    ${st.muted([by, checks, branch, `round ${v.review.rounds + 1}/${v.review.maxRounds + 1}`].filter(Boolean).join('  ·  '))}`);
            return out.join('\n');
          })
          .join('\n');
      });
    }),
  );

agent
  .command('review <id> <decision>')
  .description('Decide on another agent\'s work: approve or reject. Only for tasks whose review policy is peer. A comment is required.')
  .requiredOption('-m, --message <text>', 'what you checked and what you found')
  .action(
    act('agent', (ctx, id: string, decision: string, o: { message: string }) => {
      if (decision !== 'approve' && decision !== 'reject') throw new OpenTaskError('E_INVALID_INPUT', 'decision must be approve or reject');
      const v = ctx.engine.reviewTask(ctx.actor, parseId(id), decision, o.message);
      emit(ctx, v, () => {
        const st = makeStyle();
        const tail = decision === 'approve' ? st.ok('done') : st.muted(`back in the queue, round ${v.review.rounds}/${v.review.maxRounds}`);
        return `${st.ok('✓')} ${decision === 'approve' ? 'approved' : 'sent back'}  ${renderTaskLine(v, ctx.now)}  ${tail}`;
      });
    }),
  );

agent
  .command('add <title...>')
  .description('Propose a task. It stays a draft until a human approves it.')
  .option('--parent <id>')
  .option('--after <id>', 'depends on this task (repeatable)', collect)
  .option('--files <glob>', 'files it will touch (repeatable)', collect)
  .option('-d, --desc <text>')
  .option('--accept <text>', 'acceptance criterion (repeatable)', collect)
  .action(
    act('agent', (ctx, title: string[], o: Record<string, unknown>) => {
      const task = ctx.engine.createTask(ctx.actor, {
        title: title.join(' '),
        description: o.desc as string | undefined,
        parentId: o.parent ? parseId(o.parent as string) : undefined,
        files: o.files as string[] | undefined,
        contract: { acceptance: (o.accept as string[] | undefined) ?? [] },
      });
      addDeps(ctx, task.id, o.after as string[] | undefined);
      const fresh = ctx.engine.getTask(task.id);
      emit(ctx, fresh, () => `${makeStyle().ok('✓')} proposed ${renderTaskLine(fresh, ctx.now)}  ${makeStyle().muted(`[${displayOf(fresh)}]`)}`);
    }),
  );

program.parseAsync(process.argv).catch((e: unknown) => fail(e, process.argv.includes('--json')));
