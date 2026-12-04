import { getSymbols, type Symbols } from '../theme/symbols.js';

export interface TuiSymbols extends Symbols {
  ascii: boolean;
  /** Ink border style name. */
  border: 'round' | 'classic';
  corner: { tl: string; tr: string };
  h: string;
  fold: { open: string; closed: string; none: string };
  /** Marks the selected row. */
  mark: string;
  dot: string;
  arrow: string;
  needs: string;
  agentOn: string;
  agentOff: string;
  ellipsis: string;
  next: string;
  up: string;
  down: string;
}

/** Glyphs for the board. Plain ASCII when OPENTASK_ASCII is set or the terminal is "dumb". */
export function tuiSymbols(env: NodeJS.ProcessEnv = process.env): TuiSymbols {
  const base = getSymbols(env);
  const ascii = Boolean(env.OPENTASK_ASCII) || env.TERM === 'dumb';
  return {
    ...base,
    ascii,
    border: ascii ? 'classic' : 'round',
    corner: ascii ? { tl: '+', tr: '+' } : { tl: '╭', tr: '╮' },
    h: ascii ? '-' : '─',
    fold: ascii ? { open: 'v', closed: '>', none: ' ' } : { open: '▾', closed: '▸', none: ' ' },
    mark: ascii ? '>' : '▌',
    dot: ascii ? '-' : '·',
    arrow: ascii ? '->' : '→',
    needs: ascii ? '<-' : '←',
    agentOn: ascii ? '*' : '●',
    agentOff: ascii ? 'o' : '○',
    ellipsis: ascii ? '...' : '…',
    next: ascii ? '>' : '▸',
    up: ascii ? '^' : '↑',
    down: ascii ? 'v' : '↓',
  };
}
