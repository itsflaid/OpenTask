/** Single-line text editing, kept free of Ink so it can be unit tested. */

export interface TextState {
  value: string;
  /** Position in code points, 0..length. */
  cursor: number;
}

/** The part of Ink's `Key` that editing cares about. */
export interface KeyLike {
  leftArrow?: boolean;
  rightArrow?: boolean;
  upArrow?: boolean;
  downArrow?: boolean;
  backspace?: boolean;
  delete?: boolean;
  home?: boolean;
  end?: boolean;
  ctrl?: boolean;
  meta?: boolean;
  return?: boolean;
  escape?: boolean;
  tab?: boolean;
  shift?: boolean;
}

export const textState = (value = ''): TextState => ({ value, cursor: [...value].length });

/**
 * Apply one key press. Returns the new state, or null when the key is not an editing key
 * (Enter, Tab, Esc and the up and down arrows belong to the caller).
 */
export function editText(state: TextState, input: string, key: KeyLike): TextState | null {
  const chars = [...state.value];
  const at = Math.min(Math.max(state.cursor, 0), chars.length);
  const make = (next: string[], cursor: number): TextState => ({ value: next.join(''), cursor });

  if (key.ctrl) {
    switch (input) {
      case 'a':
        return { value: state.value, cursor: 0 };
      case 'e':
        return { value: state.value, cursor: chars.length };
      case 'u':
        return make(chars.slice(at), 0);
      case 'k':
        return make(chars.slice(0, at), at);
      case 'w': {
        let i = at;
        while (i > 0 && chars[i - 1] === ' ') i--;
        while (i > 0 && chars[i - 1] !== ' ') i--;
        return make([...chars.slice(0, i), ...chars.slice(at)], i);
      }
      default:
        return null;
    }
  }
  if (key.leftArrow) return { value: state.value, cursor: Math.max(0, at - 1) };
  if (key.rightArrow) return { value: state.value, cursor: Math.min(chars.length, at + 1) };
  if (key.home) return { value: state.value, cursor: 0 };
  if (key.end) return { value: state.value, cursor: chars.length };
  // Terminals disagree on whether Backspace is "backspace" or "delete"; both remove the character before the cursor.
  if (key.backspace || key.delete) {
    if (at === 0) return state;
    return make([...chars.slice(0, at - 1), ...chars.slice(at)], at - 1);
  }
  if (key.return || key.escape || key.tab || key.upArrow || key.downArrow || key.meta) return null;

  const clean = input.replace(/[\r\n]+/g, ' ').replace(/[\u0000-\u001f\u007f]/g, '');
  if (!clean) return null;
  const add = [...clean];
  return make([...chars.slice(0, at), ...add, ...chars.slice(at)], at + add.length);
}

/**
 * The slice of a value to draw in `width` columns so the cursor stays visible.
 * Returns the text before the cursor, the character under it (a space at the end), and the text after.
 */
export function visibleField(state: TextState, width: number): { before: string; at: string; after: string } {
  const chars = [...state.value];
  const cursor = Math.min(Math.max(state.cursor, 0), chars.length);
  const room = Math.max(3, width - 1); // one column is for the cursor itself
  let start = 0;
  if (cursor > room - 1) start = cursor - (room - 1);
  const end = Math.min(chars.length, start + room);
  const slice = chars.slice(start, end);
  const rel = cursor - start;
  return {
    before: slice.slice(0, rel).join(''),
    at: slice[rel] ?? ' ',
    after: slice.slice(rel + 1).join(''),
  };
}
