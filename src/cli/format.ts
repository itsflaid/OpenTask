import { Chalk, type ChalkInstance } from 'chalk';
import type { EventView, Evidence, HandoffView, TaskHistory, TaskView } from '../core/index.js';
import { agentColor, getTheme } from '../theme/index.js';
import { getSymbols, type Display } from '../theme/symbols.js';

export interface Style {
  fg: ChalkInstance;
  dim: ChalkInstance;
  muted: ChalkInstance;
  accent: ChalkInstance;
  info: ChalkInstance;
  ok: ChalkInstance;
  warn: ChalkInstance;
  err: ChalkInstance;
  bold: ChalkInstance;
  agent(id: string): ChalkInstance;
}

export function makeStyle(env: NodeJS.ProcessEnv = process.env): Style {
  const theme = getTheme();
  const c = env.NO_COLOR ? new Chalk({ level: 0 }) : new Chalk();
  return {
    fg: c.hex(theme.fg),
    dim: c.hex(theme.dim),
    muted: c.hex(theme.muted),
    accent: c.hex(theme.accent),
    info: c.hex(theme.info),
    ok: c.hex(theme.ok),
    warn: c.hex(theme.warn),
    err: c.hex(theme.err),
    bold: c.bold,
    agent: (id: string) => c.hex(agentColor(theme, id)),
  };
}

export const ref = (id: number): string => `OT-${id}`;

export function fmtDuration(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(s / 60);
  if (m >= 60) return `${Math.floor(m / 60)}h${String(m % 60).padStart(2, '0')}m`;
  return `${m}:${String(s % 60).padStart(2, '0')}`;
}

/** "45s", "12m", "2h05m", "3d": how long something lasted or how long ago it was. */
export function fmtSpan(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  if (h < 24) return `${h}h${String(m % 60).padStart(2, '0')}m`;
  return `${Math.floor(h / 24)}d${String(h % 24).padStart(2, '0')}h`;
}

export const fmtAgo = fmtSpan;

export function fmtClock(ts: number): string {
  const d = new Date(ts * 1000);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** "12-04 17:30": a date and a time, for lists that span more than a day. */
export function fmtStamp(ts: number): string {
  const d = new Date(ts * 1000);
  return `${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')} ${fmtClock(ts)}`;
}

function sameDay(a: number, b: number): boolean {
  return new Date(a * 1000).toDateString() === new Date(b * 1000).toDateString();
}

export function displayOf(v: TaskView): Display {
  const s = v.effectiveStatus;
  if (s === 'todo') return v.ready ? 'ready' : 'waiting';
  if (s === 'in_progress') return v.stale ? 'stale' : 'progress';
  return s;
}

function colorOf(st: Style, d: Display): ChalkInstance {
  switch (d) {
    case 'ready':
      return st.accent;
    case 'progress':
      return st.info;
    case 'stale':
    case 'review':
      return st.warn;
    case 'blocked':
      return st.err;
    case 'done':
      return st.ok;
    default:
      return st.muted;
  }
}

export function glyph(v: TaskView, st: Style = makeStyle()): string {
  const d = displayOf(v);
  return colorOf(st, d)(getSymbols().status[d]);
}

function meta(v: TaskView, now: number, st: Style): string {
  const parts: string[] = [];
  if (v.priority <= 1) parts.push((v.priority === 0 ? st.err : st.warn)(`p${v.priority}`));
  if (v.progress) parts.push(st.dim(`${v.progress.done}/${v.progress.total}`));
  if (v.claim) {
    const left = v.claim.leaseExpiresAt - now;
    const lease = left <= 0 ? st.warn('lease expired') : st.muted(fmtDuration(left));
    parts.push(`${st.agent(v.claim.agentId)(v.claim.agentId)} ${lease}`);
  } else if (v.assigneeHint) {
    parts.push(st.muted(`→ ${v.assigneeHint}`));
  }
  if (v.status === 'todo' && !v.isContainer && v.waitingOn.length > 0) {
    parts.push(st.muted(`← ${v.waitingOn.map(ref).join(' ')}`));
  }
  if (v.status === 'blocked' && v.blockedReason) parts.push(st.err(v.blockedReason));
  return parts.length ? '  ' + parts.join('  ') : '';
}

export function renderTaskLine(v: TaskView, now: number, st: Style = makeStyle()): string {
  const title = v.effectiveStatus === 'done' || v.effectiveStatus === 'cancelled' ? st.muted(v.title) : st.fg(v.title);
  return `${glyph(v, st)} ${st.muted(ref(v.id))} ${title}${meta(v, now, st)}`;
}

export function renderTree(views: TaskView[], now: number, st: Style = makeStyle()): string {
  const S = getSymbols();
  const present = new Set(views.map((v) => v.id));
  const byParent = new Map<number | null, TaskView[]>();
  for (const v of views) {
    const key = v.parentId !== null && present.has(v.parentId) ? v.parentId : null;
    const list = byParent.get(key) ?? [];
    list.push(v);
    byParent.set(key, list);
  }
  const lines: string[] = [];
  const walk = (parent: number | null, prefix: string): void => {
    const kids = byParent.get(parent) ?? [];
    kids.forEach((v, i) => {
      const last = i === kids.length - 1;
      const branch = parent === null ? '' : last ? S.last : S.branch;
      lines.push(prefix + st.muted(branch) + renderTaskLine(v, now, st));
      const next = parent === null ? '  ' : prefix + (last ? '   ' : S.pipe + '  ');
      walk(v.id, next);
    });
  };
  walk(null, '');
  return lines.join('\n');
}

export function renderBar(done: number, total: number, width = 12, st: Style = makeStyle()): string {
  const S = getSymbols();
  const filled = total === 0 ? 0 : Math.round((width * done) / total);
  return st.ok(S.bar.filled.repeat(filled)) + st.muted(S.bar.empty.repeat(width - filled));
}

export function eventSummary(e: EventView): string {
  const p = e.payload;
  const s = (k: string): string => (typeof p[k] === 'string' ? (p[k] as string) : '');
  switch (e.type) {
    case 'task.created':
      return `created "${s('title')}" (${s('status')})`;
    case 'claim.acquired':
      return `claimed, epoch ${String(p.epoch)}${Array.isArray(p.files) && p.files.length ? `, files ${(p.files as string[]).join(' ')}` : ''}`;
    case 'claim.expired':
      return `lease of ${s('agent')} expired, task back in the queue`;
    case 'claim.released':
      return `released${p.forced ? ' by force' : ''}${s('reason') ? `: ${s('reason')}` : ''}`;
    case 'task.note':
      return s('text');
    case 'task.handoff':
      return `handoff recorded${typeof p.epoch === 'number' ? `, epoch ${String(p.epoch)}` : ''}`;
    case 'task.submitted':
      return `submitted for review${s('summary') ? `: ${s('summary')}` : ''}${s('selfReview') ? ` (self-review: ${s('selfReview')})` : ''}`;
    case 'task.reviewed':
      return `${s('decision') === 'approve' ? 'approved' : 'sent back'}${s('by') === 'peer' ? ' (peer review)' : ''}${s('comment') ? `: ${s('comment')}` : ''}`;
    case 'task.escalated':
      return `handed to a human after ${String(p.rounds)} peer review rounds`;
    case 'task.blocked':
      return `blocked: ${s('reason')}`;
    case 'task.unblocked':
      return 'unblocked';
    case 'task.approved':
      return 'approved, now open for agents';
    case 'task.cancelled':
      return 'cancelled';
    case 'task.reopened':
      return `reopened from ${s('from')}`;
    case 'task.updated':
      return `edited ${Array.isArray(p.changed) ? (p.changed as string[]).join(', ') : ''}`.trim();
    case 'dependency.added':
      return `now waits for ${typeof p.dependsOn === 'number' ? ref(p.dependsOn) : 'another task'}`;
    case 'dependency.removed':
      return `no longer waits for ${typeof p.dependsOn === 'number' ? ref(p.dependsOn) : 'another task'}`;
    default:
      return e.type;
  }
}

/** One line per event. Times carry a date when the events span more than one day. */
export function renderEvents(events: EventView[], st: Style = makeStyle(), opts: { hideTask?: boolean } = {}): string {
  const first = events[0]?.ts ?? 0;
  const last = events[events.length - 1]?.ts ?? 0;
  const stamp = sameDay(first, last) ? fmtClock : fmtStamp;
  return events
    .map((e) => {
      const who = e.actor.startsWith('agent:') ? st.agent(e.actor.slice(6))(e.actor.slice(6)) : st.dim(e.actor);
      const task = e.taskId === null || opts.hideTask ? '' : ` ${st.muted(ref(e.taskId))}`;
      return `${st.muted(stamp(e.ts))}  ${who}${task}  ${st.dim(eventSummary(e))}`;
    })
    .join('\n');
}

/** The story of one task: who held it and for how long, then everything that happened. */
export function renderHistory(h: TaskHistory, now: number, st: Style = makeStyle()): string {
  const out: string[] = [];
  const tree = h.covers.length > 1;
  out.push(`${glyph(h.task, st)} ${st.bold(`${ref(h.task.id)}  ${h.task.title}`)}  ${st.muted(`[${displayOf(h.task)}]`)}${tree ? st.muted(`  with ${h.covers.length - 1} subtask${h.covers.length === 2 ? '' : 's'}`) : ''}`);
  const created = h.events.find((e) => e.type === 'task.created' && e.taskId === h.task.id);
  if (created) out.push(`  ${st.muted('created')} ${created.actor.replace(/^agent:/, '')}, ${fmtStamp(created.ts)}${now - created.ts > 60 ? st.muted(`  ${fmtAgo(now - created.ts)} ago`) : ''}`);

  out.push('', st.bold('Held by'));
  if (h.claims.length === 0) out.push(`  ${st.muted('Nobody has worked on it yet.')}`);
  for (const c of h.claims) {
    const when = `${fmtStamp(c.acquiredAt)} ${getSymbols().bar.filled === '#' ? '->' : '→'} ${c.releasedAt === null ? st.info('now') : fmtStamp(c.releasedAt)}`;
    const why = c.releasedAt === null ? st.info('still holding') : st.muted(c.reason ?? 'released');
    const which = tree ? `${st.muted(ref(c.taskId))} ` : '';
    out.push(`  ${which}${st.agent(c.agentId)(c.agentId)}  ${st.muted(`epoch ${c.epoch}`)}  ${when}  ${st.dim(fmtSpan(c.heldSec))}  ${why}`);
  }

  if (h.reviews.length) {
    out.push('', st.bold('Reviews'));
    for (const r of h.reviews) {
      const who = r.reviewer.startsWith('agent:') ? st.agent(r.reviewer.slice(6))(r.reviewer.slice(6)) : st.dim(r.reviewer);
      const verdict = r.verdict === 'reject' ? st.warn('sent back') : r.verdict === 'approve' ? st.ok('approved') : st.info('self-review');
      const which = tree ? `${st.muted(ref(r.taskId))} ` : '';
      out.push(`  ${which}${st.muted(`round ${r.round}`)}  ${who}  ${verdict}  ${st.muted(`checks ${r.evidence}`)}${r.comment ? `  ${st.dim(r.comment)}` : ''}`);
    }
  }

  out.push('', st.bold('Timeline'));
  if (h.events.length === 0) out.push(`  ${st.muted('No events.')}`);
  else out.push(...renderEvents(h.events, st, { hideTask: !tree }).split('\n').map((l) => `  ${l}`));
  return out.join('\n');
}

export function renderHandoff(h: HandoffView, st: Style = makeStyle()): string[] {
  const out: string[] = [];
  const line = (label: string, value: string): void => void out.push(`${st.muted(label.padEnd(10))}${value}`);
  if (h.done) line('done', h.done);
  if (h.remaining) line('remaining', h.remaining);
  if (h.decisions.length) line('decisions', h.decisions.join('; '));
  if (h.watchOut) line('watch out', st.warn(h.watchOut));
  if (h.files.length) line('files', h.files.join(' '));
  if (h.verify) line('verify', `$ ${h.verify}`);
  if (h.branch) line('branch', h.branch);
  return out;
}

export function evidenceSummary(e: Evidence): string {
  const n = e.runs.length;
  return `${e.status}${n ? ` · ${n} command${n === 1 ? '' : 's'}` : ''}`;
}

/** Render verify evidence: one line per command, and the end of output for failures. */
export function renderEvidence(e: Evidence, st: Style = makeStyle(), ownId?: number, maxTailLines = 12): string[] {
  if (e.runs.length === 0) return [e.status];
  const out: string[] = [];
  for (const r of e.runs) {
    const ok = r.exitCode === 0 && !r.timedOut;
    const mark = ok ? st.ok('✓') : st.err('✗');
    const label = ownId !== undefined && r.taskId !== ownId ? `${st.muted(ref(r.taskId))} ` : '';
    const meta = [
      `exit ${r.exitCode ?? 'killed'}`,
      `${(r.durationMs / 1000).toFixed(1)}s`,
      ...(r.sha ? [r.sha.slice(0, 7)] : []),
    ].join(' · ');
    out.push(`${mark} ${label}${r.cmd}  ${st.muted(meta)}`);
    if (!ok && r.tail) {
      const lines = r.tail.split('\n').slice(-maxTailLines);
      for (const line of lines) out.push(`    ${st.muted(line)}`);
    }
  }
  return out;
}

export function renderTask(v: TaskView, events: EventView[], now: number, st: Style = makeStyle()): string {
  const out: string[] = [];
  out.push(`${glyph(v, st)} ${st.bold(`${ref(v.id)}  ${v.title}`)}  ${st.muted(`[${displayOf(v)}]`)}`);
  const kv = (k: string, val: string): void => void out.push(`  ${st.muted(k.padEnd(10))}${val}`);
  if (v.description) kv('about', v.description);
  if (v.contract.objective) kv('objective', v.contract.objective);
  kv('priority', `p${v.priority}`);
  if (v.review.policy !== 'human') {
    const r = v.review;
    const parts = [r.policy === 'peer' ? 'another agent decides' : 'self-review, then a human decides'];
    if (r.rounds > 0) parts.push(`${r.rounds} sent back`);
    if (r.escalated) parts.push('escalated to a human');
    kv('review', `${r.policy}  ${st.muted(parts.join(' · '))}`);
  }
  if (v.dependsOn.length) kv('needs', v.dependsOn.map((d) => (v.waitingOn.includes(d) ? st.warn(ref(d)) : st.ok(ref(d)))).join(' '));
  if (v.contract.scope.files.length) kv('files', v.contract.scope.files.join(' '));
  if (v.verifyCmd) kv('verify', `$ ${v.verifyCmd}`);
  if (v.evidence) {
    const status = v.evidence.status === 'passed' ? st.ok(v.evidence.status) : v.evidence.status === 'failed' ? st.err(v.evidence.status) : st.muted(v.evidence.status);
    const n = v.evidence.runs.length;
    out.push(`  ${st.muted('evidence')} ${status}${n ? `  ${st.muted(`${n} command${n === 1 ? '' : 's'}`)}` : ''}`);
    out.push(...renderEvidence(v.evidence, st, v.id).map((l) => `    ${l}`));
  }
  if (v.claim) {
    const left = v.claim.leaseExpiresAt - now;
    kv('held by', `${st.agent(v.claim.agentId)(v.claim.agentId)}  epoch ${v.claim.epoch}  ${left <= 0 ? st.warn('lease expired') : `lease ${fmtDuration(left)}`}`);
  }
  if (v.blockedReason) kv('blocked', st.err(v.blockedReason));
  if (v.contract.acceptance.length) {
    out.push(`  ${st.muted('acceptance')}`);
    for (const a of v.contract.acceptance) out.push(`    ${st.muted('○')} ${a}`);
  }
  if (v.handoff) {
    out.push(`  ${st.muted('handoff')} ${st.muted(`from ${v.handoff.agentId}, epoch ${v.handoff.epoch}`)}`);
    out.push(...renderHandoff(v.handoff, st).map((l) => `    ${l}`));
  }
  if (events.length) {
    out.push('', `  ${st.muted('recent')}`);
    out.push(...renderEvents(events, st).split('\n').map((l) => '    ' + l));
  }
  return out.join('\n');
}
