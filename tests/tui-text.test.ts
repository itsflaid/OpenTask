import { describe, expect, it } from 'vitest';
import { editText, textState, visibleField, type KeyLike } from '../src/tui/input.js';
import { createInput, editForm, newForm, parseForm, splitFiles, splitItems, updatePatch } from '../src/tui/forms.js';
import { flow, lineWidth, s } from '../src/tui/lines.js';
import { clip, fmtAgo, wrap } from '../src/tui/text.js';
import { HUMAN } from '../src/core/index.js';
import { makeEngine } from './helpers/make.js';

const key = (k: KeyLike = {}): KeyLike => k;
const type = (state: ReturnType<typeof textState>, input: string, k: KeyLike = {}) => editText(state, input, key(k)) ?? state;

describe('text helpers', () => {
  it('wraps on words, keeps newlines, and splits words longer than a line', () => {
    expect(wrap('one two three four', 9)).toEqual(['one two', 'three', 'four']);
    expect(wrap('a\n\nb', 20)).toEqual(['a', '', 'b']);
    expect(wrap('abcdefghijklmnop', 6)).toEqual(['abcdef', 'ghijkl', 'mnop']);
    expect(wrap('', 10)).toEqual(['']);
  });

  it('clips with an ellipsis only when something was cut', () => {
    expect(clip('short', 10)).toBe('short');
    expect(clip('a much longer title', 8)).toBe('a much …');
    expect(clip('a much longer title', 8, '...')).toBe('a muc...');
  });

  it('says how long ago in plain words', () => {
    expect(fmtAgo(10)).toBe('just now');
    expect(fmtAgo(5 * 60)).toBe('5m ago');
    expect(fmtAgo(3 * 3600)).toBe('3h ago');
    expect(fmtAgo(5 * 86400)).toBe('5d ago');
  });

  it('flows tokens over lines with a hanging indent', () => {
    const lines = flow([s('aaa'), s('bbb'), s('ccc'), s('ddd')], 12, [s('files  ')], '       ');
    const roomy = flow([s('aaa'), s('bbb'), s('ccc'), s('ddd')], 15, [s('files  ')], '       ');
    expect(roomy.map((l) => l.map((g) => g.t).join(''))).toEqual(['files  aaa bbb', '       ccc ddd']);
    expect(lines.map((l) => l.map((g) => g.t).join(''))).toEqual(['files  aaa', '       bbb', '       ccc', '       ddd']);
    expect(lineWidth(lines[0] ?? [])).toBe(10);
  });
});

describe('single-line editing', () => {
  it('inserts at the cursor and moves it', () => {
    let st = textState('helo');
    st = type(st, '', { leftArrow: true });
    st = type(st, 'l');
    expect(st).toEqual({ value: 'hello', cursor: 4 });
    st = type(st, '', { home: true });
    st = type(st, '>');
    expect(st.value).toBe('>hello');
  });

  it('treats backspace and delete alike, because terminals disagree', () => {
    const st = textState('abc');
    expect(type(st, '', { backspace: true }).value).toBe('ab');
    expect(type(st, '', { delete: true }).value).toBe('ab');
    expect(type(textState(''), '', { backspace: true })).toEqual({ value: '', cursor: 0 });
  });

  it('has the usual control keys', () => {
    const st = textState('one two three');
    expect(type(st, 'w', { ctrl: true }).value).toBe('one two ');
    expect(type(st, 'u', { ctrl: true }).value).toBe('');
    expect(type({ value: 'one two', cursor: 3 }, 'k', { ctrl: true }).value).toBe('one');
    expect(type(st, 'a', { ctrl: true }).cursor).toBe(0);
    expect(type({ value: 'x', cursor: 0 }, 'e', { ctrl: true }).cursor).toBe(1);
  });

  it('leaves Enter, Tab, Esc and the vertical arrows to the caller', () => {
    for (const k of [{ return: true }, { tab: true }, { escape: true }, { upArrow: true }, { downArrow: true }]) {
      expect(editText(textState('x'), '', k)).toBeNull();
    }
  });

  it('flattens pasted newlines and drops control characters', () => {
    expect(type(textState(''), 'one\ntwo\u0007').value).toBe('one two');
  });

  it('counts code points, so emoji are not split', () => {
    const st = type(textState('a😀'), '', { leftArrow: true });
    expect(st.cursor).toBe(1);
    expect(type(textState('a😀'), '', { backspace: true }).value).toBe('a');
  });

  it('keeps the cursor inside the visible slice of a long value', () => {
    const v = visibleField({ value: '0123456789abcdef', cursor: 16 }, 8);
    expect(v.at).toBe(' ');
    expect(`${v.before}${v.at}${v.after}`.length).toBeLessThanOrEqual(8);
    const mid = visibleField({ value: '0123456789abcdef', cursor: 3 }, 8);
    expect(mid.before + mid.at + mid.after).toBe('0123456');
    expect(mid.at).toBe('3');
  });
});

describe('task form', () => {
  const fill = (f: ReturnType<typeof newForm>, values: Record<string, string>): ReturnType<typeof newForm> => ({
    ...f,
    fields: f.fields.map((x) => (x.key in values ? { ...x, value: values[x.key] as string } : x)),
  });

  it('splits files on commas or spaces and criteria on semicolons', () => {
    expect(splitFiles('src/api/**, tests/api/**  db/*.sql')).toEqual(['src/api/**', 'tests/api/**', 'db/*.sql']);
    expect(splitItems(' works ; ; is documented ')).toEqual(['works', 'is documented']);
  });

  it('refuses a missing title and a priority outside 0 to 3', () => {
    expect(parseForm(newForm(null))).toMatchObject({ ok: false, field: 0 });
    const bad = parseForm(fill(newForm(null), { title: 'x', priority: '7' }));
    expect(bad).toMatchObject({ ok: false });
    expect(bad.ok === false && bad.error).toMatch(/Priority/);
  });

  it('creates a task with the contract the person typed', () => {
    const { engine } = makeEngine();
    const parent = engine.createTask(HUMAN, { title: 'Parent' });
    const parsed = parseForm(
      fill(newForm(engine.getTask(parent.id)), { title: 'Coupons', files: 'src/api/coupons/**', verify: 'pnpm test coupons', accept: 'a code applies; a bad code is refused', priority: '1', for: 'opencode' }),
    );
    if (!parsed.ok) throw new Error(parsed.error);
    const t = engine.createTask(HUMAN, createInput(parsed.values, parent.id));
    expect(t).toMatchObject({ title: 'Coupons', parentId: parent.id, priority: 1, verifyCmd: 'pnpm test coupons', assigneeHint: 'opencode' });
    expect(t.contract.scope.files).toEqual(['src/api/coupons/**']);
    expect(t.contract.acceptance).toEqual(['a code applies', 'a bad code is refused']);
  });

  it('editing sends only what changed, and nothing at all when nothing did', () => {
    const { engine } = makeEngine();
    const t = engine.createTask(HUMAN, { title: 'Original', files: ['src/**'], verifyCmd: 'pnpm test', contract: { acceptance: ['works'] } });
    const same = parseForm(editForm(engine.getTask(t.id)));
    if (!same.ok) throw new Error(same.error);
    expect(updatePatch(engine.getTask(t.id), same.values)).toBeNull();

    const changed = parseForm(fill(editForm(engine.getTask(t.id)), { title: 'Renamed', verify: '', accept: 'works; is fast' }));
    if (!changed.ok) throw new Error(changed.error);
    const patch = updatePatch(engine.getTask(t.id), changed.values);
    expect(patch).toMatchObject({ title: 'Renamed', verifyCmd: null });
    expect(patch).not.toHaveProperty('files');
    const after = engine.updateTask(HUMAN, t.id, patch ?? {});
    expect(after).toMatchObject({ title: 'Renamed', verifyCmd: null });
    expect(after.contract.acceptance).toEqual(['works', 'is fast']);
    expect(after.contract.scope.files).toEqual(['src/**']);
  });
});
