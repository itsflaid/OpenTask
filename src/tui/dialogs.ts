import { ref } from '../cli/format.js';
import type { ReviewView, TaskView } from '../core/index.js';
import type { FormState } from './forms.js';
import { visibleField, type TextState } from './input.js';
import { s, type Line, type Seg } from './lines.js';
import type { Role } from './palette.js';
import type { TuiSymbols } from './symbols.js';
import { clip, fmtAgo, wrap } from './text.js';

// ------------------------------------------------------------------- modals

export type PromptPurpose = 'block' | 'reject' | 'release' | 'assign' | 'depAdd' | 'depRm';

export interface PromptModal {
  kind: 'prompt';
  purpose: PromptPurpose;
  taskId: number;
  title: string;
  label: string;
  hint: string;
  text: TextState;
  required: boolean;
  error: string | null;
}

export interface ConfirmModal {
  kind: 'confirm';
  purpose: 'cancel' | 'release';
  taskId: number;
  title: string;
  lines: string[];
}

export interface ReviewModal {
  kind: 'review';
  taskId: number;
  /** What the agent wrote when it submitted. */
  summary: string | null;
  /** Reviews already written for the work in front of you (a self-review, peer rounds). */
  reviews: ReviewView[];
}

export interface HelpModal {
  kind: 'help';
  scroll: number;
}

export interface SearchModal {
  kind: 'search';
  text: TextState;
}

export type Modal = FormState | PromptModal | ConfirmModal | ReviewModal | HelpModal | SearchModal;

/** A bordered box docked above the footer. The board only reads `title`, `lines` and `role`. */
export interface Dialog {
  title: string;
  lines: Line[];
  role: Role;
}

// ------------------------------------------------------------------- fields

/** One "label  value" line. The active field shows a cursor; an empty one shows its hint. */
function fieldLine(label: string, text: TextState, o: { active: boolean; width: number; labelW: number; hint: string; sym: TuiSymbols }): Line {
  const room = Math.max(6, o.width - 2 - o.labelW - 2);
  const head: Seg[] = [s(o.active ? o.sym.next : ' ', 'accent'), s(' '), s(label.padEnd(o.labelW), o.active ? 'fg' : 'muted', o.active)];
  if (o.active) {
    const v = visibleField(text, room);
    const out: Line = [...head, s(v.before, 'fg'), { t: v.at, c: 'fg', i: true }, s(v.after, 'fg')];
    if (!text.value) out.push(s(clip(` ${o.hint}`, Math.max(0, room - 1), o.sym.ellipsis), 'muted'));
    return out;
  }
  return [...head, text.value ? s(clip(text.value, room, o.sym.ellipsis), 'dim') : s(clip(o.hint, room, o.sym.ellipsis), 'muted')];
}

const keyHint = (pairs: Array<[string, string]>): Line => {
  const out: Line = [s(' ')];
  pairs.forEach(([k, label], i) => {
    if (i > 0) out.push(s('   '));
    out.push(s(k, 'accent', true), s(` ${label}`, 'dim'));
  });
  return out;
};

export function formDialog(f: FormState, o: { width: number; sym: TuiSymbols }): Dialog {
  const labelW = Math.max(...f.fields.map((x) => x.label.length)) + (f.fields.some((x) => x.required) ? 1 : 0) + 1;
  const lines: Line[] = f.fields.map((x, i) =>
    fieldLine(x.required ? `${x.label}*` : x.label, { value: x.value, cursor: x.cursor }, { active: i === f.active, width: o.width, labelW, hint: x.hint, sym: o.sym }),
  );
  if (f.error) lines.push([s(' '), s(`${o.sym.status.cancelled} ${f.error}`, 'err')]);
  lines.push(keyHint([['Enter', f.active === f.fields.length - 1 ? 'save' : 'next'], ['Tab', 'next field'], ['Ctrl-S', 'save'], ['Esc', 'cancel']]));
  return { title: f.heading, lines, role: 'accent' };
}

export function promptDialog(p: PromptModal, o: { width: number; sym: TuiSymbols }): Dialog {
  const lines: Line[] = [fieldLine(p.label, p.text, { active: true, width: o.width, labelW: p.label.length + 1, hint: p.hint, sym: o.sym })];
  if (p.error) lines.push([s(' '), s(`${o.sym.status.cancelled} ${p.error}`, 'err')]);
  lines.push(keyHint([['Enter', 'confirm'], ['Esc', 'cancel']]));
  return { title: p.title, lines, role: 'accent' };
}

export function searchDialog(m: SearchModal, o: { width: number; sym: TuiSymbols }): Dialog {
  return {
    title: 'Find',
    lines: [
      fieldLine('/', m.text, { active: true, width: o.width, labelW: 2, hint: 'part of a title, an OT number or an agent name', sym: o.sym }),
      keyHint([['Enter', 'keep'], ['Esc', 'clear']]),
    ],
    role: 'info',
  };
}

export function confirmDialog(c: ConfirmModal): Dialog {
  const lines: Line[] = c.lines.map((l) => [s(' '), s(l, 'fg')]);
  lines.push(keyHint([['y', 'yes'], ['n', 'no']]));
  return { title: c.title, lines, role: 'warn' };
}

/** What a reviewer needs on one screen: what the agent claims, what the checks say, and what "done" means. */
export function reviewDialog(t: TaskView, summary: string | null, reviews: ReviewView[], o: { width: number; sym: TuiSymbols; now: number; maxLines: number }): Dialog {
  const { sym } = o;
  const inner = Math.max(20, o.width - 4);
  const lines: Line[] = [];
  const kv = (label: string, rest: Seg[]): void => void lines.push([s(' '), s(label.padEnd(11), 'muted'), ...rest]);

  if (summary) {
    wrap(summary, inner - 11).forEach((l, i) => lines.push([s(' '), s(i === 0 ? 'agent says'.padEnd(11) : ' '.repeat(11), 'muted'), s(l, 'fg')]));
  }
  for (const r of reviews.slice(-3)) {
    const label = r.kind === 'self' ? 'self-review' : r.kind === 'peer' ? `${r.reviewer.replace(/^agent:/, '')}`.slice(0, 10) : 'you';
    const verdict = r.kind === 'self' ? '' : r.verdict === 'approve' ? 'approved: ' : 'sent back: ';
    wrap(`${verdict}${r.comment}`, inner - 11).forEach((l, i) => lines.push([s(' '), s(i === 0 ? label.padEnd(11) : ' '.repeat(11), 'muted'), s(l, r.verdict === 'reject' ? 'warn' : 'fg')]));
  }
  const ev = t.evidence;
  if (ev) {
    const role: Role = ev.status === 'passed' ? 'ok' : ev.status === 'failed' ? 'err' : 'warn';
    const n = ev.runs.length;
    kv('checks', [s(ev.status, role, true), s(n ? `  ${n} command${n === 1 ? '' : 's'} ${sym.dot} ${fmtAgo(o.now - ev.ranAt)}` : '', 'muted')]);
    const failed = ev.runs.find((r) => r.exitCode !== 0 || r.timedOut);
    if (failed) kv('', [s(`$ ${failed.cmd}  exit ${failed.timedOut ? 'timeout' : (failed.exitCode ?? 'killed')}`, 'err')]);
  } else {
    kv('checks', [s('none ran', 'muted')]);
  }
  if (t.handoff?.branch) kv('branch', [s(t.handoff.branch, 'fg')]);
  const acc = t.contract.acceptance;
  if (acc.length) {
    lines.push([s(' '), s('Done when', 'muted')]);
    const budget = Math.max(1, o.maxLines - lines.length - 2);
    for (const a of acc.slice(0, budget)) lines.push([s('   '), s(sym.ascii ? 'o ' : '○ ', 'muted'), s(clip(a, inner - 5, sym.ellipsis), 'fg')]);
    if (acc.length > budget) lines.push([s('   '), s(`${sym.ellipsis} ${acc.length - budget} more`, 'muted')]);
  }
  lines.push(keyHint([['a', 'approve and mark done'], ['x', 'send back with a comment'], ['Esc', 'cancel']]));
  return { title: `Review ${ref(t.id)}  ${clip(t.title, Math.max(10, inner - 14), sym.ellipsis)}`, lines, role: 'warn' };
}

// --------------------------------------------------------------------- help

export function helpLines(sym: TuiSymbols): Line[] {
  const key = (k: string, text: string): Line => [s('  '), s(k.padEnd(14), 'accent', true), s(text, 'fg')];
  const head = (t: string): Line => [s(t, 'dim', true)];
  return [
    head('Move'),
    key(`${sym.up}${sym.down}  j k`, 'select a task, scroll a panel'),
    key('g  G', 'first and last'),
    key('PgUp  PgDn', 'move by a page'),
    key('h  l  Space', 'fold or unfold a group'),
    key('Tab  1-4', 'switch panel: tasks, detail, agents, activity'),
    key('Enter', 'fold a group, open a task in Detail, jump to a task'),
    [],
    head('Find'),
    key('/', 'search titles, OT numbers and agents'),
    key('f', 'filter: open, all, ready, running, review, blocked'),
    key('Esc', 'clear the search, close a dialog'),
    [],
    head('Work'),
    key('n  N', 'new task, new subtask of the selected one'),
    key('e', 'edit title, files, check, "done when", priority'),
    key('a', 'approve an agent proposal so agents may take it'),
    key('r', 'review submitted work: approve or send back'),
    key('p  u', 'pause a task with a reason, unblock it'),
    key('x', 'take a task back from the agent that holds it'),
    key('c  o', 'cancel with its subtasks, reopen a done or cancelled task'),
    key('d  D', 'make the task wait for another, stop waiting'),
    key('@', 'reserve a task for one agent'),
    key('R', 'return tasks with an expired lease to the queue'),
    [],
    head('Other'),
    key('?', 'this help'),
    key('q  Ctrl-C', 'quit'),
    [],
    [s('  Agents propose, you decide. Nothing is done until you approve it.', 'muted')],
  ];
}
