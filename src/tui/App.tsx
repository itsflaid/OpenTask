import { Box, Text, useApp, useInput, useWindowSize, type Key } from 'ink';
import { useEffect, useMemo, useRef, useState, type ReactElement } from 'react';
import { HUMAN, type Engine, type EventView, type TaskView } from '../core/index.js';
import { OpenTaskError } from '../shared/errors.js';
import { loadSnapshot, parseTaskRef, type Snapshot } from './data.js';
import {
  confirmDialog,
  formDialog,
  helpLines,
  promptDialog,
  reviewDialog,
  searchDialog,
  type Dialog,
  type Modal,
  type PromptPurpose,
} from './dialogs.js';
import { createInput, editForm, newForm, parseForm, updatePatch, type FormState } from './forms.js';
import { editText, textState, type TextState } from './input.js';
import { s, type Line, type Row } from './lines.js';
import {
  agentRows,
  availability,
  buildRows,
  computeLayout,
  fitHints,
  FILTER_WORD,
  headerStats,
  hintsFor,
  indexOfTask,
  moveSelection,
  nextFilter,
  PANELS,
  parentOf,
  scrollTo,
  settleSelection,
  type Filter,
  type PanelId,
  type TreeRow,
} from './model.js';
import { makePalette, type Palette } from './palette.js';
import { tuiSymbols, type TuiSymbols } from './symbols.js';
import { clamp } from './text.js';
import { Panel, RowView, Styled } from './ui.js';
import { activityRow, actorName, agentRowView, detailLines, headerRow, tabsRow, taskRow } from './views.js';

export interface Toast {
  id: number;
  kind: 'ok' | 'err' | 'info';
  text: string;
  code?: string;
}

/** Everything a person controls on the board. Data from the engine lives apart, in a Snapshot. */
export interface UIState {
  focus: PanelId;
  selected: number | null;
  collapsed: ReadonlySet<number>;
  filter: Filter;
  query: string;
  modal: Modal | null;
  detailScroll: number;
  agentIndex: number;
  activityIndex: number;
  toast: Toast | null;
}

export const initialUI = (over: Partial<UIState> = {}): UIState => ({
  focus: 'tasks',
  selected: null,
  collapsed: new Set(),
  filter: 'open',
  query: '',
  modal: null,
  detailScroll: 0,
  agentIndex: 0,
  activityIndex: 0,
  toast: null,
  ...over,
});

export interface AppProps {
  engine: Engine;
  repo: string;
  env?: NodeJS.ProcessEnv;
  /** Fixed size, for tests and for `board --once`. Otherwise the terminal's size, kept up to date. */
  columns?: number;
  rows?: number;
  /** Poll the database and tick the clock. Off for a single static frame. */
  live?: boolean;
  initial?: Partial<UIState>;
}

const errText = (e: unknown): { text: string; code?: string } =>
  e instanceof OpenTaskError ? { text: e.message, code: e.code } : { text: e instanceof Error ? e.message : String(e) };

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;

export function App(props: AppProps): ReactElement {
  const { engine, repo, live = true } = props;
  const env = props.env ?? process.env;
  const pal = useMemo(() => makePalette(env), [env]);
  const sym = useMemo(() => tuiSymbols(env), [env]);
  const { exit } = useApp();
  const win = useWindowSize();
  const columns = props.columns ?? win.columns;
  const termRows = props.rows ?? win.rows;

  const [snap, setSnap] = useState<Snapshot>(() => loadSnapshot(engine));
  const [ui, setUi] = useState<UIState>(() => initialUI(props.initial));
  const [now, setNow] = useState(snap.now);
  const snapRef = useRef(snap);
  const uiRef = useRef(ui);
  const versionRef = useRef(engine.dataVersion());
  const lastIndex = useRef(0);
  const toastId = useRef(0);
  const tasksOffset = useRef(0);
  const agentsOffset = useRef(0);
  const activityOffset = useRef(0);
  const detailMax = useRef(0);
  const pageSize = useRef(8);
  const helpMax = useRef(0);

  const update = (patch: Partial<UIState>): void => {
    uiRef.current = { ...uiRef.current, ...patch };
    setUi(uiRef.current);
  };

  const reload = (): Snapshot => {
    const next = loadSnapshot(engine);
    snapRef.current = next;
    versionRef.current = engine.dataVersion();
    setSnap(next);
    setNow(next.now);
    return next;
  };

  const toast = (kind: Toast['kind'], text: string, code?: string): void => {
    toastId.current += 1;
    update({ toast: { id: toastId.current, kind, text, ...(code ? { code } : {}) } });
  };

  // ------------------------------------------------------------- derived data

  const derive = (sn: Snapshot, u: UIState): { rows: TreeRow[]; selectedId: number | null; task: TaskView | null } => {
    const rows = buildRows(sn.tasks, { collapsed: u.collapsed, filter: u.filter, query: u.query, branch: sym.branch, last: sym.last, pipe: sym.pipe });
    const selectedId = settleSelection(rows, u.selected, lastIndex.current);
    const task = selectedId === null ? null : (sn.tasks.find((t) => t.id === selectedId) ?? null);
    return { rows, selectedId, task };
  };

  const view = derive(snap, ui);
  lastIndex.current = Math.max(0, indexOfTask(view.rows, view.selectedId));
  const agents = useMemo(() => agentRows(snap.agents, snap.tasks, now), [snap, now]);
  const taskEvents = useMemo<EventView[]>(
    () => (view.selectedId === null ? [] : engine.events({ taskId: view.selectedId, limit: 10 })),
    [view.selectedId, snap, engine],
  );

  // ----------------------------------------------------------------- effects

  useEffect(() => {
    if (!live) return undefined;
    let tick = 0;
    const timer = setInterval(() => {
      tick += 1;
      if (engine.dataVersion() !== versionRef.current) reload();
      else if (tick % 2 === 0) setNow(engine.clock.now());
    }, 500);
    return () => clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [live, engine]);

  useEffect(() => {
    if (!ui.toast) return undefined;
    const id = ui.toast.id;
    const timer = setTimeout(() => {
      if (uiRef.current.toast?.id === id) update({ toast: null });
    }, ui.toast.kind === 'err' ? 8000 : 4000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ui.toast?.id]);

  // ----------------------------------------------------------------- actions

  const close = (): void => update({ modal: null });

  const select = (id: number | null): void => update({ selected: id, detailScroll: 0 });

  /** Make a task visible and selected, whatever was folded or filtered away. */
  const reveal = (id: number, sn: Snapshot = snapRef.current): void => {
    const collapsed = new Set(uiRef.current.collapsed);
    const byId = new Map(sn.tasks.map((t) => [t.id, t]));
    for (let p = byId.get(id)?.parentId ?? null; p !== null; p = byId.get(p)?.parentId ?? null) collapsed.delete(p);
    let patch: Partial<UIState> = { collapsed, selected: id, detailScroll: 0 };
    const rows = buildRows(sn.tasks, { collapsed, filter: uiRef.current.filter, query: uiRef.current.query, branch: sym.branch, last: sym.last, pipe: sym.pipe });
    if (indexOfTask(rows, id) < 0) patch = { ...patch, filter: 'all', query: '' };
    update(patch);
  };

  /** Run something the engine decides about. Success becomes a toast; a refusal is explained, never thrown. */
  const run = (okText: string, fn: () => void): boolean => {
    try {
      fn();
      reload();
      toast('ok', okText);
      return true;
    } catch (e) {
      const { text, code } = errText(e);
      toast('err', text, code);
      return false;
    }
  };

  const subtreeSize = (id: number): number => {
    const kids = snapRef.current.tasks.filter((t) => t.parentId === id && t.status !== 'cancelled');
    return kids.reduce((n, k) => n + 1 + subtreeSize(k.id), 0);
  };

  const openPrompt = (purpose: PromptPurpose, task: TaskView, o: { title: string; label: string; hint: string; value?: string; required?: boolean }): void => {
    update({
      modal: { kind: 'prompt', purpose, taskId: task.id, title: o.title, label: o.label, hint: o.hint, text: textState(o.value ?? ''), required: o.required ?? false, error: null },
    });
  };

  const submitPrompt = (m: Extract<Modal, { kind: 'prompt' }>): void => {
    const value = m.text.value.trim();
    const fail = (error: string): void => update({ modal: { ...m, error } });
    if (m.required && !value) return fail('This cannot be empty.');
    const t = snapRef.current.tasks.find((x) => x.id === m.taskId);
    if (!t) return close();
    try {
      switch (m.purpose) {
        case 'block':
          engine.blockTask(HUMAN, t.id, value);
          toast('ok', `Paused OT-${t.id}`);
          break;
        case 'reject':
          engine.reviewTask(HUMAN, t.id, 'reject', value || undefined);
          toast('ok', `Sent OT-${t.id} back to the queue`);
          break;
        case 'assign':
          engine.updateTask(HUMAN, t.id, { assigneeHint: value || null });
          toast('ok', value ? `OT-${t.id} is reserved for ${value}` : `OT-${t.id} is open to any agent`);
          break;
        case 'depAdd':
        case 'depRm': {
          const other = parseTaskRef(value);
          if (other === null) return fail('Type a task number, like 4 or OT-4.');
          if (m.purpose === 'depAdd') engine.addDependency(HUMAN, t.id, other);
          else engine.removeDependency(HUMAN, t.id, other);
          toast('ok', m.purpose === 'depAdd' ? `OT-${t.id} now waits for OT-${other}` : `OT-${t.id} no longer waits for OT-${other}`);
          break;
        }
        case 'release':
          break;
      }
      reload();
      close();
    } catch (e) {
      fail(errText(e).text);
    }
  };

  const submitForm = (f: FormState): void => {
    const parsed = parseForm(f);
    if (!parsed.ok) return update({ modal: { ...f, active: parsed.field, error: parsed.error } });
    try {
      if (f.mode === 'edit') {
        const t = snapRef.current.tasks.find((x) => x.id === f.taskId);
        const patch = t ? updatePatch(t, parsed.values) : null;
        if (!t || !patch) {
          close();
          return toast('info', 'Nothing changed');
        }
        engine.updateTask(HUMAN, t.id, patch);
        const next = reload();
        close();
        reveal(t.id, next);
        toast('ok', `Saved OT-${t.id}`);
      } else {
        const created = engine.createTask(HUMAN, createInput(parsed.values, f.parentId));
        const next = reload();
        close();
        reveal(created.id, next);
        toast('ok', `Created OT-${created.id}`);
      }
    } catch (e) {
      update({ modal: { ...f, error: errText(e).text } });
    }
  };

  const startAction = (input: string, task: TaskView | null): void => {
    const a = availability(task);
    const need = (t: TaskView | null, ok: boolean, why: string): t is TaskView => {
      if (!t) {
        toast('info', 'Select a task first');
        return false;
      }
      if (!ok) {
        toast('info', `OT-${t.id} ${why}`);
        return false;
      }
      return true;
    };
    switch (input) {
      case 'n':
        return update({ modal: newForm(null) });
      case 'N':
        if (need(task, a.sub, 'cannot get subtasks right now (it is done, cancelled or being worked on)')) update({ modal: newForm(task) });
        return;
      case 'e':
        if (need(task, a.edit, `is ${task?.status}, so it cannot be edited. Press o to reopen it`)) update({ modal: editForm(task) });
        return;
      case 'a':
        if (need(task, a.approve, 'is not an agent proposal waiting for approval')) {
          run(`Approved OT-${task.id}; agents may take it now`, () => void engine.approveTask(HUMAN, task.id, { recursive: true }));
        }
        return;
      case 'r':
        if (need(task, a.review, 'has not been submitted for review')) {
          const submitted = engine.events({ taskId: task.id, limit: 30 }).find((e) => e.type === 'task.submitted');
          const summary = typeof submitted?.payload.summary === 'string' ? submitted.payload.summary : null;
          update({ modal: { kind: 'review', taskId: task.id, summary, reviews: engine.reviews(task.id) } });
        }
        return;
      case 'p':
        if (need(task, a.pause, `is ${task?.status}, so it cannot be paused`)) {
          openPrompt('block', task, { title: `Pause OT-${task.id}`, label: 'Reason', hint: 'what is it waiting for?', required: true });
        }
        return;
      case 'u':
        if (need(task, a.unblock, 'is not blocked')) run(`Unblocked OT-${task.id}`, () => void engine.unblockTask(HUMAN, task.id));
        return;
      case 'x':
        if (need(task, a.release, 'is not held by an agent')) {
          update({
            modal: {
              kind: 'confirm',
              purpose: 'release',
              taskId: task.id,
              title: `Take OT-${task.id} back`,
              lines: [`${task.claim?.agentId ?? 'An agent'} holds it. It goes back to the queue.`, 'Their unfinished work stays in their worktree.'],
            },
          });
        }
        return;
      case 'c':
        if (need(task, a.cancel, `is ${task?.status}, so it cannot be cancelled`)) {
          const n = subtreeSize(task.id);
          update({
            modal: {
              kind: 'confirm',
              purpose: 'cancel',
              taskId: task.id,
              title: `Cancel OT-${task.id}`,
              lines: [n > 0 ? `Cancel "${task.title}" and its ${plural(n, 'subtask')}?` : `Cancel "${task.title}"?`, 'You can reopen it later.'],
            },
          });
        }
        return;
      case 'o':
        if (need(task, a.reopen, 'is not done or cancelled')) run(`Reopened OT-${task.id}`, () => void engine.reopenTask(HUMAN, task.id));
        return;
      case 'd':
        if (need(task, a.dep, `is ${task?.status}, so it cannot get new dependencies`)) {
          openPrompt('depAdd', task, { title: `OT-${task.id} waits for`, label: 'Task', hint: 'number of the task it must wait for, like 4' });
        }
        return;
      case 'D':
        if (need(task, task !== null && task.dependsOn.length > 0, 'does not wait for anything')) {
          openPrompt('depRm', task, {
            title: `OT-${task.id} stops waiting for`,
            label: 'Task',
            hint: `one of ${task.dependsOn.map((d) => d).join(', ')}`,
            value: task.dependsOn.length === 1 ? String(task.dependsOn[0]) : '',
          });
        }
        return;
      case '@':
        if (need(task, a.edit, 'cannot be reassigned')) {
          openPrompt('assign', task, { title: `Reserve OT-${task.id}`, label: 'For', hint: 'agent name, or leave empty for any agent', value: task.assigneeHint ?? '' });
        }
        return;
      case 'R': {
        try {
          const reaped = engine.reapExpired();
          reload();
          toast(reaped.length ? 'ok' : 'info', reaped.length ? `Returned ${plural(reaped.length, 'task')} to the queue` : 'No lease has expired');
        } catch (e) {
          const { text, code } = errText(e);
          toast('err', text, code);
        }
        return;
      }
    }
  };

  // ------------------------------------------------------------------ input

  const onModalKey = (m: Modal, input: string, key: Key): void => {
    switch (m.kind) {
      case 'help': {
        if (key.escape || input === 'q' || input === '?') return close();
        const step = key.downArrow || input === 'j' ? 1 : key.upArrow || input === 'k' ? -1 : key.pageDown ? pageSize.current : key.pageUp ? -pageSize.current : 0;
        if (step) update({ modal: { ...m, scroll: clamp(m.scroll + step, 0, helpMax.current) } });
        return;
      }
      case 'confirm': {
        if (input === 'y' || input === 'Y') {
          const t = snapRef.current.tasks.find((x) => x.id === m.taskId);
          close();
          if (!t) return;
          if (m.purpose === 'cancel') run(`Cancelled OT-${t.id}`, () => void engine.cancelTask(HUMAN, t.id));
          else run(`OT-${t.id} is back in the queue`, () => void engine.releaseTask(HUMAN, t.id, { reason: 'taken back from the board' }));
        } else if (input === 'n' || input === 'N' || key.escape || key.return) close();
        return;
      }
      case 'review': {
        const t = snapRef.current.tasks.find((x) => x.id === m.taskId);
        if (key.escape) return close();
        if (!t) return close();
        if (input === 'a') {
          close();
          run(`Approved OT-${t.id}. It is done`, () => void engine.reviewTask(HUMAN, t.id, 'approve'));
        } else if (input === 'x' || input === 'r') {
          openPrompt('reject', t, { title: `Send OT-${t.id} back`, label: 'Comment', hint: 'what should change? (optional)' });
        }
        return;
      }
      case 'search': {
        if (key.escape) return update({ modal: null, query: '' });
        if (key.return) return close();
        const next = editText(m.text, input, key);
        if (next) update({ modal: { ...m, text: next }, query: next.value });
        return;
      }
      case 'prompt': {
        if (key.escape) return close();
        if (key.return) return submitPrompt(m);
        const next = editText(m.text, input, key);
        if (next) update({ modal: { ...m, text: next, error: null } });
        return;
      }
      case 'form': {
        if (key.escape) return close();
        if (key.ctrl && input === 's') return submitForm(m);
        const last = m.fields.length - 1;
        if (key.return) return m.active >= last ? submitForm(m) : update({ modal: { ...m, active: m.active + 1, error: null } });
        if (key.tab || key.downArrow) {
          const step = key.shift ? -1 : 1;
          return update({ modal: { ...m, active: (m.active + step + m.fields.length) % m.fields.length, error: null } });
        }
        if (key.upArrow) return update({ modal: { ...m, active: (m.active - 1 + m.fields.length) % m.fields.length, error: null } });
        const f = m.fields[m.active];
        if (!f) return;
        if (f.key === 'priority' && /^[0-3]$/.test(input) && !key.ctrl && !key.meta) {
          // A one-digit choice: typing replaces the value instead of appending to it.
          const fields = m.fields.map((x, i) => (i === m.active ? { ...x, value: input, cursor: 1 } : x));
          return update({ modal: { ...m, fields, error: null } });
        }
        const next = editText({ value: f.value, cursor: f.cursor } satisfies TextState, input, key);
        if (next) {
          const fields = m.fields.map((x, i) => (i === m.active ? { ...x, value: next.value, cursor: next.cursor } : x));
          update({ modal: { ...m, fields, error: null } });
        }
        return;
      }
    }
  };

  const onMainKey = (input: string, key: Key): void => {
    const u = uiRef.current;
    const sn = snapRef.current;
    const d = derive(sn, u);
    const focus = u.focus;

    if (key.ctrl && input === 'c') return exit();
    if (input === 'q') return exit();
    if (input === '?') return update({ modal: { kind: 'help', scroll: 0 } });
    if (input === '/') return update({ modal: { kind: 'search', text: textState(u.query) } });
    if (input === 'f') return update({ filter: nextFilter(u.filter) });
    if (key.escape) {
      if (u.query) return update({ query: '' });
      if (focus !== 'tasks') return update({ focus: 'tasks' });
      return;
    }
    if (key.tab) {
      const at = PANELS.indexOf(focus);
      return update({ focus: PANELS[(at + (key.shift ? PANELS.length - 1 : 1)) % PANELS.length] ?? 'tasks' });
    }
    if (input >= '1' && input <= '4') return update({ focus: PANELS[Number(input) - 1] ?? 'tasks' });

    // Scroll the detail panel from anywhere.
    if (input === 'J' || (key.ctrl && input === 'd')) return update({ detailScroll: clamp(u.detailScroll + (key.ctrl ? pageSize.current : 3), 0, detailMax.current) });
    if (input === 'K' || (key.ctrl && input === 'u')) return update({ detailScroll: clamp(u.detailScroll - (key.ctrl ? pageSize.current : 3), 0, detailMax.current) });

    const down = key.downArrow || input === 'j';
    const up = key.upArrow || input === 'k';

    if (focus === 'tasks') {
      if (down) return select(moveSelection(d.rows, d.selectedId, 1));
      if (up) return select(moveSelection(d.rows, d.selectedId, -1));
      if (key.pageDown) return select(moveSelection(d.rows, d.selectedId, pageSize.current));
      if (key.pageUp) return select(moveSelection(d.rows, d.selectedId, -pageSize.current));
      if (input === 'g' || key.home) return select(d.rows[0]?.task.id ?? null);
      if (input === 'G' || key.end) return select(d.rows[d.rows.length - 1]?.task.id ?? null);
      const at = indexOfTask(d.rows, d.selectedId);
      const row = d.rows[at];
      const toggle = (fold: boolean): void => {
        if (!row) return;
        const collapsed = new Set(u.collapsed);
        if (fold) collapsed.add(row.task.id);
        else collapsed.delete(row.task.id);
        update({ collapsed });
      };
      if (key.leftArrow || input === 'h') {
        if (row?.foldable && !row.folded) return toggle(true);
        const parent = parentOf(d.rows, d.selectedId);
        return parent === null ? undefined : select(parent);
      }
      if (key.rightArrow || input === 'l') {
        if (row?.folded) return toggle(false);
        if (row?.foldable) return select(d.rows[at + 1]?.task.id ?? d.selectedId);
        return update({ focus: 'detail' });
      }
      if (input === ' ') return row?.foldable ? toggle(!row.folded) : undefined;
      if (key.return) {
        if (row?.foldable) return toggle(!row.folded);
        if (row) return update({ focus: 'detail' });
        return;
      }
    } else if (focus === 'detail') {
      if (down) return update({ detailScroll: clamp(u.detailScroll + 1, 0, detailMax.current) });
      if (up) return update({ detailScroll: clamp(u.detailScroll - 1, 0, detailMax.current) });
      if (key.pageDown) return update({ detailScroll: clamp(u.detailScroll + pageSize.current, 0, detailMax.current) });
      if (key.pageUp) return update({ detailScroll: clamp(u.detailScroll - pageSize.current, 0, detailMax.current) });
      if (input === 'g') return update({ detailScroll: 0 });
      if (input === 'G') return update({ detailScroll: detailMax.current });
      if (key.leftArrow || input === 'h') return update({ focus: 'tasks' });
    } else if (focus === 'agents') {
      const list = agentRows(sn.agents, sn.tasks, sn.now).rows;
      if (down) return update({ agentIndex: clamp(u.agentIndex + 1, 0, list.length - 1) });
      if (up) return update({ agentIndex: clamp(u.agentIndex - 1, 0, list.length - 1) });
      if (key.return) {
        const first = list[clamp(u.agentIndex, 0, list.length - 1)]?.tasks[0];
        if (first) {
          reveal(first.id, sn);
          return update({ focus: 'tasks' });
        }
        return toast('info', 'That agent is not working on anything right now');
      }
    } else {
      const list = sn.events;
      if (down) return update({ activityIndex: clamp(u.activityIndex + 1, 0, list.length - 1) });
      if (up) return update({ activityIndex: clamp(u.activityIndex - 1, 0, list.length - 1) });
      if (input === 'g') return update({ activityIndex: 0 });
      if (input === 'G') return update({ activityIndex: Math.max(0, list.length - 1) });
      if (key.return) {
        const tid = list[clamp(u.activityIndex, 0, list.length - 1)]?.taskId ?? null;
        if (tid !== null && sn.tasks.some((t) => t.id === tid)) {
          reveal(tid, sn);
          return update({ focus: 'tasks' });
        }
        return;
      }
    }
    startAction(input, d.task);
  };

  useInput((input, key) => {
    const m = uiRef.current.modal;
    if (m) onModalKey(m, input, key);
    else onMainKey(input, key);
  });

  // ------------------------------------------------------------------ layout

  const modal = ui.modal;
  const dialogWidth = Math.max(20, columns);
  let dialog: Dialog | null = null;
  const layoutProbe = computeLayout(columns, termRows, 0, agents.rows.length);
  if (modal && modal.kind !== 'help') {
    if (modal.kind === 'form') dialog = formDialog(modal, { width: dialogWidth, sym });
    else if (modal.kind === 'prompt') dialog = promptDialog(modal, { width: dialogWidth, sym });
    else if (modal.kind === 'search') dialog = searchDialog(modal, { width: dialogWidth, sym });
    else if (modal.kind === 'confirm') dialog = confirmDialog(modal);
    else {
      const t = snap.tasks.find((x) => x.id === modal.taskId);
      if (t) dialog = reviewDialog(t, modal.summary, modal.reviews, { width: dialogWidth, sym, now, maxLines: Math.max(6, layoutProbe.mainH - 4) });
    }
  }
  // A dialog may take at most what leaves the board four rows to show.
  const dialogH = dialog ? Math.min(dialog.lines.length + 2, Math.max(4, layoutProbe.mainH - 4)) : 0;
  const L = computeLayout(columns, termRows, dialogH, agents.rows.length);
  pageSize.current = Math.max(3, L.tasksH - 4);

  if (L.mode === 'tiny') {
    return (
      <Box flexDirection="column" width={columns} paddingX={1}>
        <Text color={pal.color('accent')} bold>
          OpenTask
        </Text>
        <Text color={pal.color('dim')}>{`The board needs at least 44 columns and 12 rows. This terminal is ${columns}x${termRows}.`}</Text>
      </Box>
    );
  }

  const wide = L.mode === 'wide';
  const panelW = (id: PanelId): number => (!wide ? L.columns : id === 'tasks' || id === 'agents' ? L.leftW : L.rightW);
  const panelH = (id: PanelId): number => (!wide ? L.singleH : id === 'tasks' ? L.tasksH : id === 'agents' ? L.agentsH : id === 'detail' ? L.detailH : L.activityH);
  const focusRole = (id: PanelId): { border: 'accent' | 'line'; titleRole: 'accent' | 'dim' } => (ui.focus === id ? { border: 'accent', titleRole: 'accent' } : { border: 'line', titleRole: 'dim' });

  // ------------------------------------------------------------------ panels

  const buildPanel = (id: PanelId): ReactElement => {
    const w = panelW(id);
    const h = panelH(id);
    const innerW = w - 2;
    const innerH = Math.max(1, h - 2);
    const focused = ui.focus === id;
    let title = '';
    let right: string | undefined;
    let rows: Row[] = [];
    const say = (lines: string[], role: 'muted' | 'dim' = 'muted'): Row[] => lines.map((l) => ({ left: [s(' '), s(l, role)] }));

    if (id === 'tasks') {
      const sel = indexOfTask(view.rows, view.selectedId);
      tasksOffset.current = scrollTo(tasksOffset.current, sel, innerH, view.rows.length);
      title = ['Tasks', ui.filter !== 'open' ? FILTER_WORD[ui.filter] : '', ui.query ? `"${ui.query}"` : ''].filter(Boolean).join(` ${sym.dot} `);
      right = view.rows.length ? `${Math.max(0, sel) + 1}/${view.rows.length}` : undefined;
      if (snap.tasks.length === 0) {
        rows = [
          { left: [s(' ')] },
          ...say(['No tasks yet.']).map((r) => ({ left: r.left.map((g) => ({ ...g, c: 'fg' as const, b: true })) })),
          { left: [s(' ')] },
          ...say(['Press n to create the first one,', 'or from a terminal:', '  opentask add "My first task"'], 'dim'),
        ];
      } else if (view.rows.length === 0) {
        rows = [{ left: [s(' ')] }, ...say(['Nothing matches.', ui.query ? 'Press Esc to clear the search.' : 'Press f to change the filter.'], 'dim')];
      } else {
        rows = view.rows.slice(tasksOffset.current, tasksOffset.current + innerH).map((r) => taskRow(r, { now, selected: r.task.id === view.selectedId, sym, innerW }));
      }
    } else if (id === 'detail') {
      title = view.task ? `OT-${view.task.id}` : 'Detail';
      if (!view.task) rows = say(['Select a task to see its details.']);
      else {
        const lines: Line[] = detailLines(view.task, taskEvents, { now, width: Math.max(10, innerW - 2), sym });
        detailMax.current = Math.max(0, lines.length - innerH);
        const at = clamp(ui.detailScroll, 0, detailMax.current);
        rows = lines.slice(at, at + innerH).map((l) => ({ left: [s(' '), ...l] }));
        if (lines.length > innerH) right = `${at + 1}-${Math.min(lines.length, at + innerH)}/${lines.length}${at < detailMax.current ? ` ${sym.down}` : ''}`;
      }
      if (!view.task) detailMax.current = 0;
    } else if (id === 'agents') {
      const list = agents.rows;
      const sel = clamp(ui.agentIndex, 0, Math.max(0, list.length - 1));
      agentsOffset.current = scrollTo(agentsOffset.current, sel, innerH, list.length);
      title = 'Agents';
      right = list.length ? String(list.length) : undefined;
      if (list.length === 0) rows = say(['No agent has taken work yet.', 'Start one with OPENTASK_AGENT=name set.'], 'dim');
      else rows = list.slice(agentsOffset.current, agentsOffset.current + innerH).map((r, i) => agentRowView(r, { now, selected: focused && agentsOffset.current + i === sel, sym }));
      if (agents.older > 0 && list.length > 0 && rows.length < innerH) rows.push({ left: [s(' '), s(`+${agents.older} idle for over a day`, 'muted')] });
    } else {
      const list = snap.events;
      const sel = clamp(ui.activityIndex, 0, Math.max(0, list.length - 1));
      activityOffset.current = scrollTo(activityOffset.current, sel, innerH, list.length);
      title = 'Activity';
      right = list.length ? 'newest first' : undefined;
      if (list.length === 0) rows = say(['Nothing has happened yet.'], 'dim');
      else {
        const shown = list.slice(activityOffset.current, activityOffset.current + innerH);
        const actorW = Math.min(14, Math.max(...shown.map((e) => [...actorName(e.actor).text].length)));
        rows = shown.map((e, i) => activityRow(e, { selected: focused && activityOffset.current + i === sel, sym, actorW }));
      }
    }
    const { border, titleRole } = focusRole(id);
    return <Panel key={id} title={title} right={right} width={w} height={h} rows={rows} pal={pal} sym={sym} border={border} titleRole={titleRole} />;
  };

  // ------------------------------------------------------------------ chrome

  const stats = headerStats(snap.summary);
  const head = headerRow({ repo, stats, sym, columns: L.columns });
  const arrows = `${sym.up}${sym.down}`;
  const hints = fitHints(hintsFor(view.task, { wide, stale: stats.stale, arrows }), L.columns - 2);

  const footer: Line = [s(' ')];
  if (ui.toast) {
    const t = ui.toast;
    footer.push(s(t.kind === 'ok' ? sym.status.done : t.kind === 'err' ? sym.status.cancelled : sym.dot, t.kind === 'ok' ? 'ok' : t.kind === 'err' ? 'err' : 'info', true), s(' '), s(t.text, t.kind === 'err' ? 'err' : 'fg'));
    if (t.code) footer.push(s(`  ${t.code}`, 'muted'));
  } else {
    hints.forEach((h) => footer.push(s(h.key, 'accent', true), s(` ${h.label}`, 'dim'), s('  ')));
  }

  const counts: Record<PanelId, number | null> = { tasks: view.rows.length, detail: null, agents: agents.rows.length, activity: null };
  const deep = pal.color('deep');

  const main: ReactElement =
    modal?.kind === 'help' ? (
      <HelpScreen scroll={modal.scroll} width={L.columns} height={L.mainH} pal={pal} sym={sym} maxRef={helpMax} />
    ) : wide ? (
      <Box height={L.mainH} flexShrink={0}>
        <Box flexDirection="column" width={L.leftW}>
          {buildPanel('tasks')}
          {buildPanel('agents')}
        </Box>
        <Box flexDirection="column" width={L.rightW}>
          {buildPanel('detail')}
          {buildPanel('activity')}
        </Box>
      </Box>
    ) : (
      <Box flexDirection="column" height={L.mainH} flexShrink={0}>
        <Box height={1} flexShrink={0}>
          <Text wrap="truncate">
            <Styled line={tabsRow(ui.focus, { counts })} pal={pal} />
          </Text>
        </Box>
        {buildPanel(ui.focus)}
      </Box>
    );

  return (
    <Box flexDirection="column" width={L.columns} height={L.rows}>
      <Box width={L.columns} height={1} flexShrink={0} backgroundColor={deep}>
        <RowView row={head} width={L.columns} pal={pal} />
      </Box>
      {main}
      {dialog ? <DialogBox dialog={dialog} width={L.columns} height={dialogH} pal={pal} sym={sym} /> : null}
      <Box width={L.columns} height={1} flexShrink={0} backgroundColor={deep}>
        <Text wrap="truncate">
          <Styled line={footer} pal={pal} />
        </Text>
      </Box>
    </Box>
  );
}

function DialogBox({ dialog, width, height, pal, sym }: { dialog: Dialog; width: number; height: number; pal: Palette; sym: TuiSymbols }): ReactElement {
  const rows: Row[] = dialog.lines.map((left) => ({ left }));
  return <Panel title={dialog.title} width={width} height={height} rows={rows} pal={pal} sym={sym} border={dialog.role} titleRole={dialog.role} />;
}

function HelpScreen({ scroll, width, height, pal, sym, maxRef }: { scroll: number; width: number; height: number; pal: Palette; sym: TuiSymbols; maxRef: { current: number } }): ReactElement {
  const lines = helpLines(sym);
  const inner = Math.max(1, height - 2);
  maxRef.current = Math.max(0, lines.length - inner);
  const at = clamp(scroll, 0, Math.max(0, lines.length - inner));
  const rows: Row[] = lines.slice(at, at + inner).map((left) => ({ left }));
  const right = lines.length > inner ? `${at + 1}-${Math.min(lines.length, at + inner)}/${lines.length}` : 'Esc to close';
  return <Panel title="Keys" right={right} width={width} height={height} rows={rows} pal={pal} sym={sym} border="accent" titleRole="accent" />;
}
