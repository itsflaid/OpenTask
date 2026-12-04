import type { Role } from './palette.js';

/** A run of text in one style. Panels are lists of lines, and a line is a list of these. */
export interface Seg {
  t: string;
  c?: Role;
  b?: boolean;
  /** Inverse video: the text cursor, and the selected row when colors are off. */
  i?: boolean;
}
export type Line = Seg[];

/** One row of a panel. `right` stays visible while `left` is cut to fit. */
export interface Row {
  left: Line;
  right?: Line;
  selected?: boolean;
}

export const s = (t: string, c?: Role, b = false): Seg => ({ t, ...(c ? { c } : {}), ...(b ? { b: true } : {}) });

export const textOf = (l: Line): string => l.map((g) => g.t).join('');

export const lineWidth = (l: Line): number => l.reduce((n, g) => n + [...g.t].length, 0);

/** Lay out unbreakable tokens, separated by spaces, over as many lines as `width` needs. */
export function flow(tokens: Seg[], width: number, lead: Seg[] = [], hang = ''): Line[] {
  const lines: Line[] = [];
  let cur: Line = [...lead];
  let w = lineWidth(cur);
  let empty = true;
  for (const tok of tokens) {
    const tw = [...tok.t].length;
    if (!empty && w + 1 + tw > width) {
      lines.push(cur);
      cur = hang ? [s(hang)] : [];
      w = [...hang].length;
      empty = true;
    }
    if (!empty) {
      cur.push(s(' '));
      w += 1;
    }
    cur.push(tok);
    w += tw;
    empty = false;
  }
  lines.push(cur);
  return lines;
}
