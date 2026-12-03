#!/usr/bin/env node
import { Command } from 'commander';
import path from 'node:path';
import { openDb } from '../db/open.js';
import { Engine, HUMAN, type Actor, type TaskView } from './runtime.js';
import { gateHuman } from './guard.js';
import { resolveAgentActor } from './identity.js';
import { installSkills, upsertAgentsBlock, type SkillsTarget } from './init.js';
import { startMcpServer } from '../mcp/index.js';
import { locate } from '../shared/paths.js';
import { OpenTaskError } from '../shared/errors.js';
import { renderDoctor, runDoctor } from './doctor.js';
import {
  displayOf,
  fmtClock,
  makeStyle,
  ref,
  renderBar,
  renderEvents,
  renderTask,
  renderTaskLine,
  renderTree,
} from './format.js';

interface Ctx {
  engine: Engine;
  actor: Actor;
  json: boolean;
  worktreeRoot: string;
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
  return { engine, actor, json: Boolean(opts.json), worktreeRoot: loc.worktreeRoot, now: engine.clock.now() };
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
  .description('Coordination and verification layer for humans and AI coding agents.')
  .version('0.0.1')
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
  .option('--files <glob>', 'replace the file scope (repeatable)', collect)
  .option('--verify <cmd>')
  .option('--for <agent>')
  .action(
    act('human', (ctx, id: string, o: Record<string, unknown>) => {
      const v = ctx.engine.updateTask(ctx.actor, parseId(id), {
        title: o.title as string | undefined,
        description: o.desc as string | undefined,
        priority: o.priority === undefined ? undefined : Number(o.priority),
        files: o.files as string[] | undefined,
        verifyCmd: o.verify as string | undefined,
        assigneeHint: o.for as string | undefined,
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
  .description('Recent activity')
  .option('-n, --limit <n>', 'how many events', '20')
  .option('--task <id>', 'only this task')
  .action(
    act('human', (ctx, o: { limit: string; task?: string }) => {
      const ev = ctx.engine.events({ limit: Number(o.limit), taskId: o.task ? parseId(o.task) : undefined }).reverse();
      emit(ctx, ev, () => (ev.length ? renderEvents(ev) : makeStyle().muted('No activity yet.')));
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
  .description('Interactive terminal board (milestone V0.5)')
  .action(() => {
    console.error('The interactive board arrives in V0.5. For now: "opentask list", "opentask log".');
    process.exit(1);
  });

program
  .command('mcp')
  .description('Start the MCP server for agents (stdio; identity from OPENTASK_AGENT)')
  .action(async () => {
    await startMcpServer();
  });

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
          lines.push(st.warn(`  taken over from ${r.previous.agentId} (${r.previous.reason ?? 'released'}). Read the notes: opentask agent show ${r.task.id}`));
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
  .description('Hand the work over for human review')
  .option('-m, --message <text>', 'summary and evidence')
  .action(
    act('agent', (ctx, id: string, o: { message?: string }) => {
      const v = ctx.engine.submitTask(ctx.actor, parseId(id), { summary: o.message });
      emit(ctx, v, () => `${makeStyle().ok('✓')} submitted  ${renderTaskLine(v, ctx.now)}`);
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
