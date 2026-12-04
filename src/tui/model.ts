import { canTransition } from '../core/transitions.js';
import type { AgentView, Summary, TaskView } from '../core/index.js';
import { displayOf } from '../cli/format.js';
import type { Display } from '../theme/symbols.js';
import type { Role } from './palette.js';
import { clamp } from './text.js';

// ---------------------------------------------------------------- statuses

export const STATUS_WORD: Record<Display, string> = {
  draft: 'draft',
  waiting: 'waiting',
  ready: 'ready',
  progress: 'in progress',
  stale: 'lease expired',
  blocked: 'blocked',
  review: 'in review',
  done: 'done',
  cancelled: 'cancelled',
};

export function statusRole(d: Display): Role {
  switch (d) {
    case 'ready':
      return 'accent';
    case 'progress':
      return 'info';
    case 'stale':
    case 'review':
      return 'warn';
    case 'blocked':
      return 'err';
    case 'done':
      return 'ok';
    default:
      return 'muted';
  }
}

export { displayOf };

// ----------------------------------------------------------------- filters

export const FILTERS = ['open', 'all', 'ready', 'running', 'review', 'blocked'] as const;
export type Filter = (typeof FILTERS)[number];

export const FILTER_WORD: Record<Filter, string> = {
  open: 'open',
  all: 'all',
  ready: 'ready',
  running: 'running',
  review: 'review',
  blocked: 'blocked',
};

export function nextFilter(f: Filter): Filter {
  return FILTERS[(FILTERS.indexOf(f) + 1) % FILTERS.length] ?? 'open';
}

function passesFilter(t: TaskView, f: Filter): boolean {
  switch (f) {
    case 'all':
      return true;
    case 'open':
      // Same rule as `opentask list`: hide cancelled work and finished top-level work.
      return t.effectiveStatus !== 'cancelled' && !(t.effectiveStatus === 'done' && t.parentId === null);
    case 'ready':
      return t.ready;
    case 'running':
      return !t.isContainer && t.status === 'in_progress';
    case 'review':
      return !t.isContainer && t.status === 'review';
    case 'blocked':
      return !t.isContainer && t.status === 'blocked';
  }
}

function matchesQuery(t: TaskView, q: string): boolean {
  if (!q) return true;
  const hay = `ot-${t.id} #${t.id} ${t.title} ${t.claim?.agentId ?? ''} ${t.assigneeHint ?? ''}`.toLowerCase();
  return q.split(/\s+/).every((word) => hay.includes(word));
}

// -------------------------------------------------------------------- tree

export interface TreeRow {
  task: TaskView;
  /** Branch drawing in front of the task, such as "  │  └─ ". */
  prefix: string;
  foldable: boolean;
  folded: boolean;
  /** Descendants hidden by folding. */
  hidden: number;
}

export interface TreeOptions {
  collapsed: ReadonlySet<number>;
  filter: Filter;
  query: string;
  branch: string;
  last: string;
  pipe: string;
}

/** The visible, ordered rows of the task tree for the current filter, search and folding. */
export function buildRows(tasks: readonly TaskView[], o: TreeOptions): TreeRow[] {
  const ids = new Set(tasks.map((t) => t.id));
  const kids = new Map<number | null, TaskView[]>();
  for (const t of tasks) {
    const key = t.parentId !== null && ids.has(t.parentId) ? t.parentId : null;
    const list = kids.get(key) ?? [];
    list.push(t);
    kids.set(key, list);
  }
  const q = o.query.trim().toLowerCase();
  // While narrowing the list every match is shown, whatever was folded.
  const narrowing = q.length > 0 || (o.filter !== 'open' && o.filter !== 'all');

  const keep = new Map<number, boolean>();
  const visit = (t: TaskView): boolean => {
    const below = (kids.get(t.id) ?? []).map(visit);
    const res = (passesFilter(t, o.filter) && matchesQuery(t, q)) || below.some(Boolean);
    keep.set(t.id, res);
    return res;
  };
  (kids.get(null) ?? []).forEach(visit);

  const countBelow = (id: number): number =>
    (kids.get(id) ?? []).filter((k) => keep.get(k.id)).reduce((n, k) => n + 1 + countBelow(k.id), 0);

  const rows: TreeRow[] = [];
  const walk = (parent: number | null, indent: string): void => {
    const list = (kids.get(parent) ?? []).filter((t) => keep.get(t.id));
    list.forEach((t, i) => {
      const isLast = i === list.length - 1;
      const foldable = (kids.get(t.id) ?? []).some((k) => keep.get(k.id));
      const folded = foldable && !narrowing && o.collapsed.has(t.id);
      rows.push({
        task: t,
        prefix: indent + (parent === null ? '' : isLast ? o.last : o.branch),
        foldable,
        folded,
        hidden: folded ? countBelow(t.id) : 0,
      });
      if (!folded) walk(t.id, parent === null ? '  ' : indent + (isLast ? '   ' : `${o.pipe}  `));
    });
  };
  walk(null, '');
  return rows;
}

export const indexOfTask = (rows: readonly TreeRow[], id: number | null): number =>
  id === null ? -1 : rows.findIndex((r) => r.task.id === id);

/** Keep a selection valid after the rows change: the same task if it is still shown, else the nearest row. */
export function settleSelection(rows: readonly TreeRow[], id: number | null, lastIndex: number): number | null {
  if (rows.length === 0) return null;
  if (indexOfTask(rows, id) >= 0) return id;
  return rows[clamp(lastIndex, 0, rows.length - 1)]?.task.id ?? null;
}

export function moveSelection(rows: readonly TreeRow[], id: number | null, delta: number): number | null {
  if (rows.length === 0) return null;
  const at = indexOfTask(rows, id);
  const next = clamp((at < 0 ? 0 : at) + delta, 0, rows.length - 1);
  return rows[next]?.task.id ?? null;
}

/** The task above a row in the tree, for "go to parent". */
export function parentOf(rows: readonly TreeRow[], id: number | null): number | null {
  const t = rows[indexOfTask(rows, id)]?.task;
  return t?.parentId ?? null;
}

/** Scroll offset that keeps `index` inside a window of `height` rows. */
export function scrollTo(offset: number, index: number, height: number, count: number): number {
  if (height <= 0 || count <= height) return 0;
  let o = offset;
  if (index < o) o = index;
  if (index >= o + height) o = index - height + 1;
  return clamp(o, 0, count - height);
}

// ----------------------------------------------------------------- agents

export interface AgentRow {
  agent: AgentView;
  state: 'working' | 'stale' | 'idle';
  tasks: TaskView[];
}

/** Agents that hold something, then the ones seen in the last day. Older ones are only counted. */
export function agentRows(agents: readonly AgentView[], tasks: readonly TaskView[], now: number): { rows: AgentRow[]; older: number } {
  const byId = new Map(tasks.map((t) => [t.id, t]));
  const all: AgentRow[] = agents.map((agent) => {
    const held = agent.activeTasks.map((id) => byId.get(id)).filter((t): t is TaskView => t !== undefined);
    const stale = held.some((t) => t.stale);
    return { agent, tasks: held, state: held.length === 0 ? 'idle' : stale ? 'stale' : 'working' };
  });
  const order = { working: 0, stale: 1, idle: 2 } as const;
  const shown = all.filter((r) => r.state !== 'idle' || now - r.agent.lastSeen < 24 * 3600);
  shown.sort((a, b) => order[a.state] - order[b.state] || b.agent.lastSeen - a.agent.lastSeen);
  return { rows: shown, older: all.length - shown.length };
}

// ----------------------------------------------------------------- actions

export interface Avail {
  edit: boolean;
  approve: boolean;
  review: boolean;
  pause: boolean;
  unblock: boolean;
  release: boolean;
  cancel: boolean;
  reopen: boolean;
  dep: boolean;
  sub: boolean;
}

/** What a human may do with a task right now. The engine stays the authority; this only decides what to offer. */
export function availability(t: TaskView | null): Avail {
  if (!t) {
    return { edit: false, approve: false, review: false, pause: false, unblock: false, release: false, cancel: false, reopen: false, dep: false, sub: false };
  }
  const open = t.status !== 'done' && t.status !== 'cancelled';
  return {
    edit: open,
    approve: t.status === 'draft',
    review: t.status === 'review',
    pause: canTransition(t.status, 'blocked'),
    unblock: t.status === 'blocked',
    release: t.claim !== null,
    cancel: canTransition(t.status, 'cancelled'),
    reopen: !open,
    dep: t.status === 'draft' || t.status === 'todo' || t.status === 'blocked',
    sub: open && t.claim === null,
  };
}

// -------------------------------------------------------------------- hints

export interface Hint {
  key: string;
  label: string;
}

export interface HintContext {
  wide: boolean;
  stale: number;
  arrows: string;
}

/** Key hints for the footer, most relevant first, always ending with help and quit. */
export function hintsFor(task: TaskView | null, ctx: HintContext): { main: Hint[]; tail: Hint[] } {
  const a = availability(task);
  const main: Hint[] = [];
  if (a.approve) main.push({ key: 'a', label: 'approve' });
  if (a.review) main.push({ key: 'r', label: 'review' });
  if (a.unblock) main.push({ key: 'u', label: 'unblock' });
  if (a.release) main.push({ key: 'x', label: 'take back' });
  if (a.reopen) main.push({ key: 'o', label: 'reopen' });
  if (a.pause) main.push({ key: 'p', label: 'pause' });
  if (a.edit) main.push({ key: 'e', label: 'edit' });
  main.push({ key: 'n', label: 'new' });
  if (a.cancel) main.push({ key: 'c', label: 'cancel' });
  if (ctx.stale > 0) main.push({ key: 'R', label: 'reap' });
  main.push({ key: '/', label: 'find' });
  main.push({ key: 'f', label: 'filter' });
  main.push({ key: ctx.arrows, label: 'move' });
  main.push({ key: ctx.wide ? 'tab' : '1-4', label: 'panel' });
  return { main, tail: [{ key: '?', label: 'help' }, { key: 'q', label: 'quit' }] };
}

/** Choose the hints that fit in `width`. The tail always stays. */
export function fitHints(h: { main: Hint[]; tail: Hint[] }, width: number): Hint[] {
  const cost = (x: Hint): number => [...x.key].length + 1 + [...x.label].length + 2;
  let budget = width - h.tail.reduce((n, x) => n + cost(x), 0) - 1;
  const out: Hint[] = [];
  for (const x of h.main) {
    if (cost(x) > budget) break;
    out.push(x);
    budget -= cost(x);
  }
  return [...out, ...h.tail];
}

// ------------------------------------------------------------------ summary

export interface HeaderStats {
  done: number;
  total: number;
  ready: number;
  review: number;
  blocked: number;
  running: number;
  stale: number;
  agents: number;
}

export function headerStats(sum: Summary): HeaderStats {
  return {
    done: sum.byStatus.done ?? 0,
    total: sum.total,
    ready: sum.ready,
    review: sum.byStatus.review ?? 0,
    blocked: sum.byStatus.blocked ?? 0,
    running: sum.byStatus.in_progress ?? 0,
    stale: sum.stale,
    agents: sum.activeAgents,
  };
}

// ------------------------------------------------------------------- layout

export type PanelId = 'tasks' | 'detail' | 'agents' | 'activity';
export const PANELS: readonly PanelId[] = ['tasks', 'detail', 'agents', 'activity'];

export interface Layout {
  mode: 'wide' | 'narrow' | 'tiny';
  columns: number;
  /** Rows the board draws: one less than the terminal, so it never scrolls the screen. */
  rows: number;
  leftW: number;
  rightW: number;
  /** Height of the area between header and footer, below any dialog. */
  mainH: number;
  tasksH: number;
  agentsH: number;
  detailH: number;
  activityH: number;
  /** Height of a single panel in narrow mode (below the tab strip). */
  singleH: number;
}

export const WIDE_AT = 100;
export const MIN_COLUMNS = 44;
export const MIN_ROWS = 12;

export function computeLayout(columns: number, terminalRows: number, dialogH: number, agentCount: number): Layout {
  const rows = Math.max(1, terminalRows - 1);
  const mode = columns < MIN_COLUMNS || terminalRows < MIN_ROWS ? 'tiny' : columns >= WIDE_AT ? 'wide' : 'narrow';
  const mainH = Math.max(3, rows - 2 - dialogH);
  const leftW = Math.floor(columns / 2);
  const rightW = columns - leftW;

  const agentsH = clamp(agentCount + 2, 4, 8);
  const agentsFit = clamp(agentsH, 3, Math.max(3, mainH - 6));
  const tasksH = Math.max(3, mainH - agentsFit);

  const activityWant = clamp(Math.round(mainH * 0.4), 5, 12);
  const activityH = clamp(activityWant, 3, Math.max(3, mainH - 6));
  const detailH = Math.max(3, mainH - activityH);

  return { mode, columns, rows, leftW, rightW, mainH, tasksH, agentsH: agentsFit, detailH, activityH, singleH: Math.max(3, mainH - 1) };
}
