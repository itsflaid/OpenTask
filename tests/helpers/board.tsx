import { render } from 'ink';
import { PassThrough } from 'node:stream';
import { createElement } from 'react';
import type { Engine } from '../../src/core/index.js';
import { App, type UIState } from '../../src/tui/App.js';

const KEYS: Record<string, string> = {
  up: '\u001b[A',
  down: '\u001b[B',
  right: '\u001b[C',
  left: '\u001b[D',
  enter: '\r',
  esc: '\u001b',
  tab: '\t',
  'shift-tab': '\u001b[Z',
  backspace: '\u007f',
  pgdn: '\u001b[6~',
  pgup: '\u001b[5~',
  space: ' ',
  'ctrl-s': '\u0013',
  'ctrl-c': '\u0003',
  'ctrl-u': '\u0015',
  'ctrl-a': '\u0001',
  'ctrl-e': '\u0005',
};

// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]/g;

export const strip = (s: string): string => s.replace(ANSI, '');

const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export interface MountedBoard {
  /** The latest full frame, without colors. */
  frame(): string;
  /** The latest frame with its color codes. */
  raw(): string;
  /** Press keys by name ("down", "enter", "esc", "ctrl-s") or as literal text ("n", "y"). */
  press(...keys: string[]): Promise<void>;
  /** Type text into the focused field. */
  type(text: string): Promise<void>;
  unmount(): void;
}

/** Run the real board against a fake terminal, so tests press keys and read what is drawn. */
export async function mountBoard(
  engine: Engine,
  o: { columns?: number; rows?: number; env?: NodeJS.ProcessEnv; initial?: Partial<UIState>; repo?: string; live?: boolean } = {},
): Promise<MountedBoard> {
  const columns = o.columns ?? 120;
  const rows = o.rows ?? 34;
  const stdin = new PassThrough() as PassThrough & Record<string, unknown>;
  stdin.isTTY = true;
  stdin.setRawMode = () => stdin;
  stdin.ref = () => stdin;
  stdin.unref = () => stdin;
  let last = '';
  const stdout = new PassThrough() as PassThrough & Record<string, unknown>;
  stdout.isTTY = true;
  stdout.columns = columns;
  stdout.rows = rows;
  stdout.on('data', (chunk: Buffer) => {
    last = chunk.toString('utf8');
  });
  const app = render(
    createElement(App, { engine, repo: o.repo ?? 'demo', env: o.env ?? { NO_COLOR: '1' }, columns, rows, live: o.live ?? false, ...(o.initial ? { initial: o.initial } : {}) }),
    // Debug mode writes every frame whole, which is what a test wants to read.
    { stdin: stdin as never, stdout: stdout as never, stderr: stdout as never, debug: true, exitOnCtrlC: false, patchConsole: false, interactive: true },
  );
  await wait(40);
  const press = async (...keys: string[]): Promise<void> => {
    for (const k of keys) {
      stdin.write(KEYS[k] ?? k);
      // Ink waits 20 ms before it treats a lone ESC as an escape key. Give it
      // enough room to flush, or the next key is handled first on a slow host.
      await wait(KEYS[k] === '\u001b' ? 80 : 25);
    }
  };
  return {
    frame: () => strip(last),
    raw: () => last,
    press,
    type: async (text) => {
      for (const ch of text) {
        stdin.write(ch);
        await wait(8);
      }
      await wait(25);
    },
    unmount: () => app.unmount(),
  };
}
