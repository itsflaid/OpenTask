import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Engine, HUMAN } from '../src/core/index.js';
import { openDb } from '../src/db/open.js';
import { MCP_TOOLS } from '../src/mcp/index.js';
import { TSX_LOADER } from './helpers/tsx.js';

const cli = path.resolve('src/cli/index.ts');

interface ToolRun {
  isError: boolean;
  text: string;
  json: any;
}

function childEnv(overrides: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value;
  }
  delete env.OPENTASK_AGENT;
  delete env.OPENTASK_PROVIDER;
  delete env.OPENTASK_DB;
  return { ...env, ...overrides };
}

/** Run the CLI against the test database, exactly as a human would read the same board. */
function cliShow(id: number): { status: string; code: number } {
  const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, 'show', String(id), '--json'], {
    cwd: process.cwd(),
    encoding: 'utf8',
    env: childEnv({ OPENTASK_DB: dbPath, NO_COLOR: '1' }),
  });
  const parsed = JSON.parse(r.stdout) as { task: { status: string } };
  return { status: parsed.task.status, code: r.status ?? -1 };
}

let root: string;
let dbPath: string;
let client: Client;
let transport: StdioClientTransport;

async function connect(): Promise<{ client: Client; transport: StdioClientTransport }> {
  const t = new StdioClientTransport({
    command: process.execPath,
    args: ['--import', TSX_LOADER, cli, 'mcp'],
    cwd: process.cwd(),
    env: childEnv({
      OPENTASK_DB: dbPath,
      OPENTASK_AGENT: 'opencode#2',
      OPENTASK_PROVIDER: 'opencode',
    }),
    stderr: 'pipe',
  });
  const c = new Client({ name: 'opentask-mcp-test', version: '0.0.1' });
  await c.connect(t);
  return { client: c, transport: t };
}

async function call(name: string, args: Record<string, unknown> = {}): Promise<ToolRun> {
  const result = await client.callTool({ name, arguments: args });
  const content = result.content as Array<{ type: string; text?: string }>;
  const text = content.find((part) => part.type === 'text')?.text ?? '';
  let json: unknown = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { isError: result.isError === true, text, json };
}

describe('mcp server', () => {
  beforeAll(async () => {
    root = mkdtempSync(path.join(tmpdir(), 'opentask-mcp-'));
    dbPath = path.join(root, 'board.db');
    const seed = openDb(dbPath);
    const engine = new Engine(seed);
    // `submit` runs this command. Keep it trivially green in tests that do not test verification.
    engine.createTask(HUMAN, {
      title: 'MCP task',
      files: ['src/api/**'],
      verifyCmd: 'node -e "process.exit(0)"',
    });
    engine.createTask(HUMAN, { title: 'Other task', files: ['src/other/**'] });
    seed.close();

    ({ client, transport } = await connect());
  });

  afterAll(async () => {
    await client?.close();
    await transport?.close();
    try {
      rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      /* the OS may still hold the WAL file; the temp folder is disposable */
    }
  });

  it('exposes exactly the agent tools, and none that approves, cancels or reopens', async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...MCP_TOOLS].sort());

    const names = tools.map((t) => t.name);
    for (const forbidden of ['approve', 'cancel', 'reopen', 'unblock', 'release_force']) {
      expect(names).not.toContain(forbidden);
    }
    for (const forbidden of ['approve', 'cancel']) {
      const refused = await call(forbidden, { id: 1 });
      expect(refused.isError).toBe(true);
      expect(refused.text).toContain('not found');
    }
  });

  it('runs claim, note and submit through the server; the CLI sees the same status', async () => {
    const claimed = await call('claim', { id: 1, files: ['src/api/**'] });
    expect(claimed.isError).toBe(false);
    expect(claimed.json.claim.agentId).toBe('opencode#2');
    expect(claimed.json.claim.worktree).toBe(process.cwd());
    expect(claimed.json.task.status).toBe('in_progress');

    const noted = await call('note', { id: 1, text: 'tables written' });
    expect(noted.isError).toBe(false);
    expect(noted.json.contractChanged).toBe(false);

    const submitted = await call('submit', { id: 1, summary: 'pnpm test api: 14 passed' });
    expect(submitted.isError).toBe(false);
    expect(submitted.json.status).toBe('review');

    expect(cliShow(1)).toEqual({ status: 'review', code: 0 });
  });

  it('returns engine failures as isError with the same E_* code as the CLI', async () => {
    const missing = await call('show', { id: 9999 });
    expect(missing.isError).toBe(true);
    expect(missing.json.error.code).toBe('E_NOT_FOUND');

    const notOwner = await call('submit', { id: 2, summary: 'nope' });
    expect(notOwner.isError).toBe(true);
    expect(notOwner.json.error.code).toBe('E_NOT_OWNER');
  });

  it('records a structured handoff through the server and shows it on the task', async () => {
    const claimed = await call('claim', { id: 2, files: ['src/other/**'] });
    expect(claimed.isError).toBe(false);

    const handoff = await call('handoff', {
      id: 2,
      done: 'the parser',
      remaining: 'the writer',
      decisions: ['snapshot at release'],
      watch_out: 'do not rewrite the event log',
      files: ['src/other/parser.ts'],
      verify: 'pnpm test other',
      branch: 'ot-2',
    });
    expect(handoff.isError).toBe(false);
    expect(handoff.json.done).toBe('the parser');
    expect(handoff.json.decisions).toEqual(['snapshot at release']);

    const shown = await call('show', { id: 2 });
    expect(shown.json.task.handoff.watchOut).toBe('do not rewrite the event log');
    expect(shown.json.task.handoff.branch).toBe('ot-2');
  });

  it('takes identity from OPENTASK_AGENT, never from a tool argument', async () => {
    const proposed = await call('add', { title: 'Identity check', as: 'opencode#1' });
    if (proposed.isError) {
      expect(proposed.text).toContain('E_');
    } else {
      expect(proposed.json.createdBy).toBe('agent:opencode#2');
      expect(proposed.json.createdBy).not.toBe('agent:opencode#1');
      expect(proposed.json.status).toBe('draft');
    }
  });

  it('refuses to start without OPENTASK_AGENT', () => {
    const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, 'mcp'], {
      cwd: process.cwd(),
      encoding: 'utf8',
      env: childEnv({ OPENTASK_DB: dbPath }),
      timeout: 30_000,
    });
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain('OPENTASK_AGENT');
  });

  it('lists reviewable work, and refuses a decision the task does not allow', async () => {
    const queue = await call('reviews', {});
    expect(queue.isError).toBe(false);
    expect(queue.json).toEqual([]);
    const refused = await call('review', { id: 1, decision: 'approve', comment: 'looks fine' });
    expect(refused.isError).toBe(true);
    const noComment = await call('review', { id: 1, decision: 'approve', comment: '' });
    expect(noComment.isError).toBe(true);
  });
});
