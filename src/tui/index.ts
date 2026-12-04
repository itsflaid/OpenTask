import { createElement } from 'react';
import type { Engine } from '../core/index.js';

export interface BoardOptions {
  engine: Engine;
  /** Shown in the header, usually the repository folder's name. */
  repo: string;
  env?: NodeJS.ProcessEnv;
}

/**
 * Run the interactive board until the person quits. Ink and React load here, not at startup,
 * so every other command starts as fast as before.
 */
export async function startBoard(opts: BoardOptions): Promise<void> {
  const { render } = await import('ink');
  const { App } = await import('./App.js');
  const out = process.stdout;
  const alternate = Boolean(out.isTTY);
  // The alternate screen leaves the person's scrollback untouched and restores it on exit.
  if (alternate) out.write('\u001b[?1049h');
  const restore = (): void => {
    if (alternate) out.write('\u001b[?1049l');
  };
  process.once('exit', restore);
  try {
    const app = render(createElement(App, { engine: opts.engine, repo: opts.repo, env: opts.env ?? process.env }), {
      exitOnCtrlC: true,
      patchConsole: false,
      incrementalRendering: true,
    });
    await app.waitUntilExit();
  } finally {
    process.removeListener('exit', restore);
    restore();
  }
}

/** One frame as text, without a terminal. Used by `opentask board --once` and by tests. */
export async function renderBoardOnce(opts: BoardOptions & { columns: number; rows: number }): Promise<string> {
  const { renderToString } = await import('ink');
  const { App } = await import('./App.js');
  return renderToString(
    createElement(App, { engine: opts.engine, repo: opts.repo, env: opts.env ?? process.env, columns: opts.columns, rows: opts.rows, live: false }),
    { columns: opts.columns },
  );
}
