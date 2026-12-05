import { eventSummary, fmtClock, fmtDuration, ref } from '../cli/format.js';
import type { EventView, TaskView } from '../core/index.js';
import { flow, lineWidth, s, type Line, type Row, type Seg } from './lines.js';
import {
  availability,
  displayOf,
  STATUS_WORD,
  statusRole,
  type AgentRow,
  type HeaderStats,
  type PanelId,
  type TreeRow,
} from './model.js';
import type { Role } from './palette.js';
import type { TuiSymbols } from './symbols.js';
import { clip, fmtAgo, wrap } from './text.js';

// -------------------------------------------------------------------- names

/** How an actor from the event log reads on screen. */
export function actorName(actor: string): { text: string; role: Role } {
  if (actor === 'human') return { text: 'you', role: 'accent' };
  if (actor === 'system') return { text: 'system', role: 'muted' };
  const id = actor.startsWith('agent:') ? actor.slice('agent:'.length) : actor;
  return { text: id, role: `agent:${id}` };
}

// -------------------------------------------------------------------- tasks

/** Right-hand facts of a task row, most important first. Fewer are kept when the panel is narrow. */
function taskMeta(r: TreeRow, now: number, sym: TuiSymbols, cap: number): Line {
  const t = r.task;
  const parts: Array<{ prio: number; line: Line }> = [];
  if (t.claim) {
    const left = t.claim.leaseExpiresAt - now;
    parts.push({
      prio: 0,
      line: [s(t.claim.agentId, `agent:${t.claim.agentId}`), s(' '), left <= 0 ? s('lease expired', 'warn') : s(fmtDuration(left), 'muted')],
    });
  } else if (t.assigneeHint) {
    parts.push({ prio: 0, line: [s(`${sym.arrow} ${t.assigneeHint}`, 'muted')] });
  }
  if (t.progress) parts.push({ prio: 1, line: [s(`${t.progress.done}/${t.progress.total}`, 'dim')] });
  if (t.priority <= 1) parts.push({ prio: 2, line: [s(`p${t.priority}`, t.priority === 0 ? 'err' : 'warn')] });
  if (t.status === 'todo' && !t.isContainer && t.waitingOn.length > 0) {
    parts.push({ prio: 3, line: [s(`${sym.needs} ${t.waitingOn.map(ref).join(' ')}`, 'muted')] });
  }
  if (r.hidden > 0) parts.push({ prio: 4, line: [s(`+${r.hidden}`, 'muted')] });

  const width = (list: typeof parts): number => list.reduce((n, p, i) => n + lineWidth(p.line) + (i > 0 ? 2 : 0), 0);
  while (parts.length > 1 && width(parts) > cap) {
    let worst = 0;
    parts.forEach((p, i) => {
      if (p.prio > (parts[worst]?.prio ?? 0)) worst = i;
    });
    parts.splice(worst, 1);
  }
  // Display order: priority and waiting first, who holds it last, so the eye finds the agent at the edge.
  const order = [2, 3, 4, 1, 0];
  parts.sort((a, b) => order.indexOf(a.prio) - order.indexOf(b.prio));
  const out: Line = [];
  parts.forEach((p, i) => {
    if (i > 0) out.push(s('  '));
    out.push(...p.line);
  });
  return out;
}

export function taskRow(r: TreeRow, o: { now: number; selected: boolean; sym: TuiSymbols; innerW: number }): Row {
  const t = r.task;
  const d = displayOf(t);
  const finished = t.effectiveStatus === 'done' || t.effectiveStatus === 'cancelled';
  // Top-level rows keep a two-column fold slot so containers and plain tasks line up; nested rows only spend it on a group.
  const foldGlyph = r.folded ? o.sym.fold.closed : o.sym.fold.open;
  const fold = r.foldable ? `${foldGlyph} ` : r.prefix === '' ? '  ' : '';
  const left: Line = [
    s(o.selected ? o.sym.mark : ' ', 'accent'),
    s(' '),
    s(r.prefix, 'muted'),
    s(fold, 'muted'),
    s(o.sym.status[d], statusRole(d), o.selected),
    s(' '),
    s(ref(t.id), 'muted'),
    s(' '),
    s(t.title, finished ? 'muted' : 'fg', o.selected),
  ];
  const right = taskMeta(r, o.now, o.sym, Math.max(10, Math.floor(o.innerW * 0.45)));
  return { left, right: right.length ? [s('  '), ...right, s(' ')] : undefined, selected: o.selected };
}

// ------------------------------------------------------------------- agents

export function agentRowView(r: AgentRow, o: { now: number; selected: boolean; sym: TuiSymbols }): Row {
  const a = r.agent;
  const color: Role = r.state === 'idle' ? 'muted' : r.state === 'stale' ? 'warn' : `agent:${a.id}`;
  const left: Line = [
    s(o.selected ? o.sym.mark : ' ', 'accent'),
    s(' '),
    s(r.state === 'idle' ? o.sym.agentOff : o.sym.agentOn, color),
    s(' '),
    s(a.id, r.state === 'idle' ? 'dim' : `agent:${a.id}`, o.selected),
    s('  '),
  ];
  const first = r.tasks[0];
  if (first) {
    left.push(s(ref(first.id), 'muted'), s(' '), s(first.title, 'fg'));
    if (r.tasks.length > 1) left.push(s(`  +${r.tasks.length - 1}`, 'muted'));
  } else {
    left.push(s('idle', 'muted'));
  }
  let right: Line;
  if (r.state === 'idle') right = [s('  '), s(`seen ${fmtAgo(o.now - a.lastSeen)}`, 'muted'), s(' ')];
  else {
    const soonest = Math.min(...r.tasks.map((t) => t.claim?.leaseExpiresAt ?? Infinity));
    const left2 = soonest - o.now;
    right = [s('  '), left2 <= 0 ? s('lease expired', 'warn') : s(fmtDuration(left2), 'muted'), s(' ')];
  }
  return { left, right, selected: o.selected };
}

// ----------------------------------------------------------------- activity

export function activityRow(e: EventView, o: { selected: boolean; sym: TuiSymbols; actorW?: number }): Row {
  const who = actorName(e.actor);
  const name = o.actorW ? clip(who.text, o.actorW, o.sym.ellipsis).padEnd(o.actorW) : who.text;
  const left: Line = [s(o.selected ? o.sym.mark : ' ', 'accent'), s(' '), s(fmtClock(e.ts), 'muted'), s('  '), s(name, who.role)];
  if (e.taskId !== null) left.push(s(' '), s(ref(e.taskId), 'muted'));
  left.push(s('  '), s(eventSummary(e), 'dim'));
  return { left, selected: o.selected };
}

// ------------------------------------------------------------------- header

export function headerRow(o: { repo: string; stats: HeaderStats; sym: TuiSymbols; columns: number }): Row {
  const { stats: st, sym } = o;
  const left: Line = [s(' '), s(`${sym.ascii ? '*' : '◆'} OpenTask`, 'accent', true), s('  '), s(o.repo, 'dim')];

  const chips: Array<{ prio: number; line: Line }> = [];
  if (st.review > 0) chips.push({ prio: 0, line: [s(`${sym.status.review} ${st.review} to review`, 'warn', true)] });
  if (st.blocked > 0) chips.push({ prio: 1, line: [s(`${sym.status.blocked} ${st.blocked} blocked`, 'err')] });
  if (st.stale > 0) chips.push({ prio: 2, line: [s(`${sym.status.stale} ${st.stale} stale`, 'warn')] });
  chips.push({ prio: 3, line: [s(`${sym.status.ready} ${st.ready} ready`, 'accent')] });
  chips.push({ prio: 4, line: [s(`${sym.agentOn} ${st.agents} ${st.agents === 1 ? 'agent' : 'agents'}`, 'dim')] });

  const barW = 12;
  const filled = st.total === 0 ? 0 : Math.round((barW * st.done) / st.total);
  const bar: Line = [
    s(sym.bar.filled.repeat(filled), 'ok'),
    s(sym.bar.empty.repeat(barW - filled), 'muted'),
    s(' '),
    s(`${st.done}/${st.total} done`, 'dim'),
  ];

  const room = o.columns - lineWidth(left) - 4;
  const build = (list: typeof chips): Line => {
    const out: Line = [...bar];
    for (const c of list) out.push(s('   '), ...c.line);
    return out;
  };
  const shown = [...chips];
  while (shown.length > 0 && lineWidth(build(shown)) > room) shown.pop();
  const right = lineWidth(build(shown)) > room ? [s(`${st.done}/${st.total}`, 'dim')] : build(shown);
  return { left, right: [...right, s(' ')] };
}

export function tabsRow(active: PanelId, o: { counts: Record<PanelId, number | null> }): Line {
  const names: Array<[PanelId, string]> = [
    ['tasks', 'Tasks'],
    ['detail', 'Detail'],
    ['agents', 'Agents'],
    ['activity', 'Activity'],
  ];
  const out: Line = [s(' ')];
  names.forEach(([id, name], i) => {
    const n = o.counts[id];
    const text = `${i + 1} ${name}${n === null ? '' : ` ${n}`}`;
    out.push(id === active ? { ...s(` ${text} `, 'accent', true), i: true } : s(` ${text} `, 'muted'));
  });
  return out;
}

// ------------------------------------------------------------------- detail

/** What the person looking at this task most likely wants to do next, in words. */
export function nextStep(t: TaskView): { text: string; key?: string } {
  const a = availability(t);
  if (t.isContainer && t.progress) {
    return { text: `Groups ${t.progress.total} subtasks, ${t.progress.done} done.` };
  }
  switch (t.status) {
    case 'draft': {
      const who = actorName(t.createdBy).text;
      return { text: `Proposed by ${who}. Agents cannot take it until you approve it.`, key: 'a' };
    }
    case 'review': {
      const ev = t.evidence;
      const checks = ev ? (ev.status === 'passed' ? 'Checks passed.' : ev.status === 'failed' ? 'Checks failed.' : `Checks ${ev.status}.`) : 'No checks ran.';
      const r = t.review;
      if (r.awaiting === 'peer') {
        return { text: `Waiting for another agent to review it (round ${r.rounds + 1} of ${r.maxRounds + 1}). ${checks} You can decide too.`, key: 'r' };
      }
      if (r.escalated) return { text: `Escalated to you: peer review did not settle after ${r.rounds} rounds. ${checks}`, key: 'r' };
      if (r.policy === 'self') return { text: `Submitted with a self-review by ${t.review.author ?? 'the agent'}. ${checks}`, key: 'r' };
      return { text: `Submitted for your review. ${checks}`, key: 'r' };
    }
    case 'blocked':
      return { text: t.blockedReason ? `Blocked: ${t.blockedReason}` : 'Blocked.', key: 'u' };
    case 'in_progress':
      if (t.stale) return { text: 'The lease ran out. The task returns to the queue when an agent asks for work.', key: 'R' };
      return { text: `${t.claim?.agentId ?? 'An agent'} is working on it.`, key: a.release ? 'x' : undefined };
    case 'todo':
      if (t.waitingOn.length > 0) return { text: `Waiting for ${t.waitingOn.map(ref).join(', ')}.` };
      return { text: 'Ready. The next agent that asks for work can take it.' };
    case 'done':
      return { text: 'Done.', key: 'o' };
    case 'cancelled':
      return { text: 'Cancelled.', key: 'o' };
  }
}

const KEY_VERB: Record<string, string> = {
  a: 'to approve',
  r: 'to review',
  u: 'to unblock',
  R: 'to return it to the queue',
  x: 'to take it back',
  o: 'to reopen',
};

function section(title: string, width: number, sym: TuiSymbols): Line {
  const fill = Math.max(2, width - 4 - [...title].length);
  return [s(`${sym.h}${sym.h} `, 'muted'), s(title, 'dim', true), s(` ${sym.h.repeat(fill)}`, 'muted')];
}

const LABEL_W = 11;

function kv(label: string, text: string, width: number, role: Role = 'fg'): Line[] {
  const lines = wrap(text, Math.max(8, width - LABEL_W));
  return lines.map((l, i) => [s(i === 0 ? label.padEnd(LABEL_W) : ' '.repeat(LABEL_W), 'muted'), s(l, role)]);
}

function bullets(items: string[], width: number, mark: string, role: Role = 'fg'): Line[] {
  const out: Line[] = [];
  for (const item of items) {
    wrap(item, Math.max(8, width - 3)).forEach((l, i) => out.push([s(i === 0 ? `${mark} ` : '  ', 'muted'), s(l, role)]));
  }
  return out;
}

/** The whole detail panel for one task, wrapped to `width`. The panel scrolls over these lines. */
export function detailLines(t: TaskView, events: EventView[], o: { now: number; width: number; sym: TuiSymbols }): Line[] {
  const { sym, width, now } = o;
  const d = displayOf(t);
  const out: Line[] = [];
  const blank = (): void => void out.push([]);

  // Title
  const lead = `${sym.status[d]} ${ref(t.id)}  `;
  wrap(t.title, Math.max(8, width - [...lead].length)).forEach((l, i) =>
    out.push(i === 0 ? [s(`${sym.status[d]} `, statusRole(d), true), s(`${ref(t.id)}  `, 'muted'), s(l, 'fg', true)] : [s(' '.repeat([...lead].length)), s(l, 'fg', true)]),
  );

  // Status line
  const bits: Line[] = [[s(STATUS_WORD[d], statusRole(d), true)]];
  if (t.claim) {
    const left = t.claim.leaseExpiresAt - now;
    bits.push([s('held by '), s(t.claim.agentId, `agent:${t.claim.agentId}`), s(`, epoch ${t.claim.epoch}`, 'muted')]);
    bits.push(left <= 0 ? [s('lease expired', 'warn')] : [s(`lease ${fmtDuration(left)}`, 'dim')]);
  }
  if (t.priority <= 1) bits.push([s(`priority p${t.priority}`, t.priority === 0 ? 'err' : 'warn')]);
  if (t.assigneeHint && !t.claim) bits.push([s(`reserved for ${t.assigneeHint}`, 'dim')]);
  const status: Line = [];
  bits.forEach((b, i) => {
    if (i > 0) status.push(s(` ${sym.dot} `, 'muted'));
    status.push(...b);
  });
  out.push(status);
  blank();

  // What to do next
  const step = nextStep(t);
  wrap(step.text, Math.max(8, width - 2)).forEach((l, i) => out.push([s(i === 0 ? `${sym.next} ` : '  ', 'accent'), s(l, 'fg')]));
  if (step.key) out.push([s('  Press ', 'dim'), s(step.key, 'accent', true), s(` ${KEY_VERB[step.key] ?? ''}`.trimEnd(), 'dim')]);
  blank();

  const c = t.contract;
  if (t.description) out.push(...kv('about', t.description, width));
  if (c.objective) out.push(...kv('objective', c.objective, width));
  if (t.dependsOn.length) {
    const tokens: Seg[] = t.dependsOn.map((id) => (t.waitingOn.includes(id) ? s(`${sym.status.waiting} ${ref(id)}`, 'warn') : s(`${sym.status.done} ${ref(id)}`, 'ok')));
    out.push(...flow(tokens, width, [s('needs'.padEnd(LABEL_W), 'muted')], ' '.repeat(LABEL_W)));
  }
  if (c.scope.files.length) out.push(...flow(c.scope.files.map((f) => s(f, 'fg')), width, [s('files'.padEnd(LABEL_W), 'muted')], ' '.repeat(LABEL_W)));
  if (t.verifyCmd) out.push(...kv('verify', `$ ${t.verifyCmd}`, width, 'dim'));
  if (t.assigneeHint && t.claim) out.push(...kv('reserved', t.assigneeHint, width, 'dim'));
  if (t.review.policy !== 'human') {
    const r = t.review;
    const extra = r.rounds > 0 ? ` ${sym.dot} ${r.rounds} sent back${r.escalated ? ' ' + sym.dot + ' escalated to you' : ''}` : '';
    out.push(...kv('review', `${r.policy === 'peer' ? 'another agent' : 'self-review, then you'}${extra}`, width, 'dim'));
  }
  if (out.length > 0 && out[out.length - 1]?.length !== 0) blank();

  // Evidence
  if (t.evidence) {
    const ev = t.evidence;
    out.push(section('Checks', width, sym));
    const role: Role = ev.status === 'passed' ? 'ok' : ev.status === 'failed' ? 'err' : 'muted';
    out.push([s(ev.status, role, true), s(ev.runs.length ? `  ${ev.runs.length} command${ev.runs.length === 1 ? '' : 's'}, ${fmtAgo(now - ev.ranAt)}` : '', 'muted')]);
    for (const r of ev.runs) {
      const ok = r.exitCode === 0 && !r.timedOut;
      const meta = [`exit ${r.timedOut ? 'timeout' : (r.exitCode ?? 'killed')}`, `${(r.durationMs / 1000).toFixed(1)}s`, ...(r.sha ? [r.sha.slice(0, 7)] : [])].join(` ${sym.dot} `);
      const own = r.taskId === t.id ? '' : `${ref(r.taskId)} `;
      wrap(`${own}$ ${r.cmd}`, Math.max(8, width - 2)).forEach((l, i) =>
        out.push([s(i === 0 ? `${ok ? sym.status.done : sym.status.cancelled} ` : '  ', ok ? 'ok' : 'err'), s(l, 'fg')]),
      );
      out.push([s('  '), s(meta, 'muted')]);
      if (!ok && r.tail) {
        for (const l of r.tail.split('\n').filter((x) => x.trim()).slice(-6)) out.push([s('    '), s([...l].slice(0, Math.max(4, width - 4)).join(''), 'muted')]);
      }
    }
    blank();
  }

  // Contract
  if (c.acceptance.length || c.constraints.length || c.notes) {
    out.push(section('Contract', width, sym));
    if (c.acceptance.length) {
      out.push([s('Done when', 'dim')]);
      out.push(...bullets(c.acceptance, width, sym.ascii ? 'o' : '○'));
    }
    if (c.constraints.length) {
      out.push([s('Constraints', 'dim')]);
      out.push(...bullets(c.constraints, width, sym.ascii ? '-' : '•'));
    }
    if (c.notes) out.push(...kv('notes', c.notes, width, 'dim'));
    blank();
  }

  // Handoff
  if (t.handoff) {
    const h = t.handoff;
    out.push(section(`Handoff from ${h.agentId}`, width, sym));
    if (h.done) out.push(...kv('done', h.done, width));
    if (h.remaining) out.push(...kv('remaining', h.remaining, width));
    for (const x of h.decisions) out.push(...kv('decided', x, width));
    if (h.watchOut) out.push(...kv('watch out', h.watchOut, width, 'warn'));
    if (h.files.length) out.push(...kv('files', h.files.join(' '), width));
    if (h.verify) out.push(...kv('verify', `$ ${h.verify}`, width, 'dim'));
    if (h.branch) out.push(...kv('branch', h.branch, width));
    blank();
  }

  // History, newest first
  if (events.length) {
    out.push(section('History', width, sym));
    for (const e of events) {
      const who = actorName(e.actor);
      const head: Seg[] = [s(fmtClock(e.ts), 'muted'), s('  '), s(who.text, who.role), s('  ')];
      const headW = lineWidth(head);
      wrap(eventSummary(e), Math.max(8, width - headW)).forEach((l, i) => out.push(i === 0 ? [...head, s(l, 'dim')] : [s(' '.repeat(headW)), s(l, 'dim')]));
    }
  }
  while (out.length > 0 && out[out.length - 1]?.length === 0) out.pop();
  return out;
}
