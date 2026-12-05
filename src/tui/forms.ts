import type { CreateTaskInput, UpdateTaskInput } from '../core/engine.js';
import { REVIEW_POLICIES, type ReviewPolicy, type TaskView } from '../core/index.js';
import { textState } from './input.js';

export type FieldKey = 'title' | 'about' | 'files' | 'verify' | 'accept' | 'priority' | 'review' | 'for';

export interface FormField {
  key: FieldKey;
  label: string;
  /** Shown while the field is empty. */
  hint: string;
  value: string;
  cursor: number;
  required?: boolean;
}

export interface FormState {
  kind: 'form';
  mode: 'new' | 'sub' | 'edit';
  taskId: number | null;
  parentId: number | null;
  heading: string;
  fields: FormField[];
  active: number;
  error: string | null;
}

export interface FormValues {
  title: string;
  about: string;
  files: string[];
  verify: string;
  accept: string[];
  priority: number;
  review: ReviewPolicy;
  forAgent: string;
}

const field = (key: FieldKey, label: string, hint: string, value = '', required = false): FormField => ({
  key,
  label,
  hint,
  value,
  cursor: textState(value).cursor,
  ...(required ? { required: true } : {}),
});

/** Files are separated by commas or spaces; "Done when" items by semicolons. */
export const splitFiles = (raw: string): string[] => raw.split(/[\s,]+/).map((x) => x.trim()).filter(Boolean);
export const splitItems = (raw: string): string[] => raw.split(';').map((x) => x.trim()).filter(Boolean);

function fields(t: TaskView | null, inherited: ReviewPolicy = 'human'): FormField[] {
  return [
    field('title', 'Title', 'what needs doing', t?.title ?? '', true),
    field('about', 'About', 'a sentence of context (optional)', t?.description ?? ''),
    field('files', 'Files', 'src/api/**, tests/api/**  (what it may touch)', t?.contract.scope.files.join(', ') ?? ''),
    field('verify', 'Check', 'command that proves it works, e.g. pnpm test', t?.verifyCmd ?? ''),
    field('accept', 'Done when', 'criteria separated by ;  (optional)', t?.contract.acceptance.join('; ') ?? ''),
    field('priority', 'Priority', '0 urgent · 1 high · 2 normal · 3 low', t ? String(t.priority) : '2', true),
    field('review', 'Review', 'who decides: human, peer (another agent) or self', t?.review.policy ?? inherited, true),
    field('for', 'Reserved for', 'an agent name, or leave empty for anyone', t?.assigneeHint ?? ''),
  ];
}

export function newForm(parent: TaskView | null): FormState {
  return {
    kind: 'form',
    mode: parent ? 'sub' : 'new',
    taskId: null,
    parentId: parent?.id ?? null,
    heading: parent ? `New subtask of OT-${parent.id}` : 'New task',
    fields: fields(null, parent?.review.policy),
    active: 0,
    error: null,
  };
}

export function editForm(t: TaskView): FormState {
  return { kind: 'form', mode: 'edit', taskId: t.id, parentId: null, heading: `Edit OT-${t.id}`, fields: fields(t), active: 0, error: null };
}

export function parseForm(f: FormState): { ok: true; values: FormValues } | { ok: false; error: string; field: number } {
  const get = (k: FieldKey): string => (f.fields.find((x) => x.key === k)?.value ?? '').trim();
  const index = (k: FieldKey): number => Math.max(0, f.fields.findIndex((x) => x.key === k));
  const title = get('title');
  if (!title) return { ok: false, error: 'A task needs a title.', field: index('title') };
  const rawPriority = get('priority') || '2';
  if (!/^[0-3]$/.test(rawPriority)) return { ok: false, error: 'Priority is 0 (urgent) to 3 (low).', field: index('priority') };
  const review = (get('review') || 'human').toLowerCase();
  if (!(REVIEW_POLICIES as readonly string[]).includes(review)) return { ok: false, error: 'Review is human, peer or self.', field: index('review') };
  return {
    ok: true,
    values: {
      title,
      about: get('about'),
      files: splitFiles(get('files')),
      verify: get('verify'),
      accept: splitItems(get('accept')),
      priority: Number(rawPriority),
      review: review as ReviewPolicy,
      forAgent: get('for'),
    },
  };
}

export function createInput(v: FormValues, parentId: number | null): CreateTaskInput {
  return {
    title: v.title,
    ...(v.about ? { description: v.about } : {}),
    ...(parentId !== null ? { parentId } : {}),
    priority: v.priority,
    reviewPolicy: v.review,
    ...(v.files.length ? { files: v.files } : {}),
    ...(v.verify ? { verifyCmd: v.verify } : {}),
    ...(v.accept.length ? { contract: { acceptance: v.accept } } : {}),
    ...(v.forAgent ? { assigneeHint: v.forAgent } : {}),
  };
}

const same = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x, i) => x === b[i]);

/** Only what changed, so an edit does not bump the contract version for nothing. Null when nothing changed. */
export function updatePatch(t: TaskView, v: FormValues): UpdateTaskInput | null {
  const patch: UpdateTaskInput = {};
  if (v.title !== t.title) patch.title = v.title;
  if (v.about !== t.description) patch.description = v.about;
  if (v.priority !== t.priority) patch.priority = v.priority;
  if (v.review !== t.review.policy) patch.reviewPolicy = v.review;
  if (!same(v.files, t.contract.scope.files)) patch.files = v.files;
  if (!same(v.accept, t.contract.acceptance)) patch.contract = { ...t.contract, acceptance: v.accept };
  if ((v.verify || null) !== t.verifyCmd) patch.verifyCmd = v.verify || null;
  if ((v.forAgent || null) !== t.assigneeHint) patch.assigneeHint = v.forAgent || null;
  return Object.keys(patch).length === 0 ? null : patch;
}
