export type Display =
  | 'draft'
  | 'waiting'
  | 'ready'
  | 'progress'
  | 'stale'
  | 'blocked'
  | 'review'
  | 'done'
  | 'cancelled';

export interface Symbols {
  status: Record<Display, string>;
  branch: string;
  last: string;
  pipe: string;
  bar: { filled: string; empty: string };
}

const UNICODE: Symbols = {
  status: {
    draft: '◌',
    waiting: '○',
    ready: '◇',
    progress: '◐',
    stale: '◐',
    blocked: '⊘',
    review: '◉',
    done: '✓',
    cancelled: '✗',
  },
  branch: '├─ ',
  last: '└─ ',
  pipe: '│',
  bar: { filled: '▰', empty: '▱' },
};

const ASCII: Symbols = {
  status: {
    draft: '.',
    waiting: 'o',
    ready: '*',
    progress: '~',
    stale: '~',
    blocked: '!',
    review: '?',
    done: 'v',
    cancelled: 'x',
  },
  branch: '|- ',
  last: '`- ',
  pipe: '|',
  bar: { filled: '#', empty: '-' },
};

/** Plain ASCII when OPENTASK_ASCII is set or the terminal is "dumb". */
export function getSymbols(env: NodeJS.ProcessEnv = process.env): Symbols {
  return env.OPENTASK_ASCII || env.TERM === 'dumb' ? ASCII : UNICODE;
}
