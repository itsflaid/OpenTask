/**
 * Milestone V0.2: a thin MCP adapter over the engine. It exposes the agent surface only,
 * so an agent connected through MCP has no tool that can approve or cancel work.
 * Spec: docs/MCP-SPEC.md
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { Engine, agentActor, type Actor } from '../core/index.js';
import { openDb } from '../db/open.js';
import { OpenTaskError } from '../shared/errors.js';
import { locate } from '../shared/paths.js';
import { VERSION } from '../version.js';

export const MCP_TOOLS = [
  'ready',
  'mine',
  'show',
  'claim',
  'note',
  'handoff',
  'release',
  'block',
  'submit',
  'add',
  'reviews',
  'review',
] as const;

const SERVER_NAME = 'opentask';
const SERVER_VERSION = VERSION;

export interface McpContext {
  engine: Engine;
  actor: Actor;
  worktreeRoot: string;
}

/**
 * The MCP server takes its identity from the server configuration (`OPENTASK_AGENT`),
 * never from a tool argument. A missing name is a configuration error, not something
 * an agent may fix by passing `as` to a tool.
 */
export function resolveMcpActor(env: NodeJS.ProcessEnv): Actor {
  const named = env.OPENTASK_AGENT?.trim();
  if (!named) {
    throw new OpenTaskError(
      'E_INVALID_INPUT',
      'OPENTASK_AGENT must be set in the MCP server configuration, for example "opencode#1"',
    );
  }
  const prefix = /^([a-z0-9-]+)[#@:]/i.exec(named)?.[1];
  const provider = env.OPENTASK_PROVIDER?.trim() || prefix?.toLowerCase() || 'agent';
  return agentActor(named, provider);
}

function text(value: unknown): CallToolResult {
  return { content: [{ type: 'text', text: JSON.stringify(value, null, 2) }] };
}

function failure(e: unknown): CallToolResult {
  const error =
    e instanceof OpenTaskError
      ? e.toJSON()
      : { code: 'E_INTERNAL' as const, message: e instanceof Error ? e.message : String(e) };
  return { isError: true, content: [{ type: 'text', text: JSON.stringify({ error }, null, 2) }] };
}

/** Turn engine work into a tool result: success data, or the same E_* payload the CLI prints. */
function guard(fn: () => unknown): CallToolResult {
  try {
    return text(fn());
  } catch (e) {
    return failure(e);
  }
}

const idSchema = z.number().int().positive().describe('Task id, for example 12 (OT-12)');
const filesSchema = z.array(z.string().min(1)).optional().describe('File or glob patterns this claim will edit');
const leaseSchema = z.number().int().min(1).max(86_400).optional().describe('Lease length in seconds; default 1800');
const acceptSchema = z.array(z.string()).optional().describe('Acceptance criteria for the proposed task');

export function createMcpServer(ctx: McpContext): McpServer {
  const { engine, actor, worktreeRoot } = ctx;
  const server = new McpServer({ name: SERVER_NAME, version: SERVER_VERSION });

  server.registerTool(
    'ready',
    {
      description: 'List tasks this agent may take now, highest priority first.',
      annotations: { readOnlyHint: true },
    },
    () => guard(() => engine.readyTasks()),
  );

  server.registerTool(
    'mine',
    {
      description: 'List the tasks this agent currently holds.',
      annotations: { readOnlyHint: true },
    },
    () => guard(() => engine.heldBy(actor.id)),
  );

  server.registerTool(
    'show',
    {
      description: 'Read one task: contract, scope, dependencies and recent events.',
      inputSchema: { id: idSchema },
      annotations: { readOnlyHint: true },
    },
    ({ id }) =>
      guard(() => {
        const task = engine.getTask(id);
        return { task, events: engine.events({ taskId: task.id, limit: 8 }).reverse() };
      }),
  );

  server.registerTool(
    'claim',
    {
      description: 'Take a ready task and declare the files you will edit.',
      inputSchema: { id: idSchema, files: filesSchema, lease_sec: leaseSchema },
    },
    ({ id, files, lease_sec }) =>
      guard(() => engine.claimTask(actor, id, { files, leaseSec: lease_sec, worktree: worktreeRoot })),
  );

  server.registerTool(
    'note',
    {
      description: 'Record progress; also renews the lease.',
      inputSchema: { id: idSchema, text: z.string().min(1).describe('What you did and what is next') },
    },
    ({ id, text: body }) => guard(() => engine.addNote(actor, id, body) ?? { ok: true }),
  );

  server.registerTool(
    'handoff',
    {
      description:
        'Record the structured handoff for the task you hold: what is done, what is left, the traps, and how to verify.',
      inputSchema: {
        id: idSchema,
        done: z.string().optional().describe('What is finished and where it lives'),
        remaining: z.string().optional().describe('What is left, in the order you would do it'),
        decisions: z.array(z.string()).optional().describe('A decision and why'),
        watch_out: z.string().optional().describe('A trap the next agent should know'),
        files: z.array(z.string()).optional().describe('Files you changed or created'),
        verify: z.string().optional().describe('The exact command that shows the current state'),
        branch: z.string().optional().describe('Branch or stash you left the work on'),
      },
    },
    ({ id, done, remaining, decisions, watch_out, files, verify, branch }) =>
      guard(() =>
        engine.setHandoff(actor, id, {
          done,
          remaining,
          decisions,
          watchOut: watch_out,
          files,
          verify,
          branch,
        }),
      ),
  );

  server.registerTool(
    'release',
    {
      description: 'Give the task back with a handoff message so the next agent can continue.',
      inputSchema: { id: idSchema, message: z.string().optional().describe('State of the work for the next agent') },
    },
    ({ id, message }) =>
      guard(() => {
        if (message) engine.addNote(actor, id, `handoff: ${message}`);
        return engine.releaseTask(actor, id, { reason: message });
      }),
  );

  server.registerTool(
    'block',
    {
      description: 'Report a blocker; the task leaves the queue until a human unblocks it.',
      inputSchema: { id: idSchema, reason: z.string().min(1).describe('What is blocking the task') },
    },
    ({ id, reason }) => guard(() => engine.blockTask(actor, id, reason)),
  );

  server.registerTool(
    'submit',
    {
      description:
        'Hand the work over for review. The verify command runs first in your worktree; a failure rejects this call with E_VERIFY_FAILED. If the task asks for a self-review, pass self_review.',
      inputSchema: {
        id: idSchema,
        summary: z.string().optional().describe('Summary and evidence'),
        with_deps: z.boolean().optional().describe('Also run the verify command of direct dependencies that are done'),
        self_review: z.string().optional().describe('What you checked against each acceptance criterion; required when the task asks for a self-review'),
      },
    },
    ({ id, summary, with_deps, self_review }) =>
      guard(() => engine.submitTask(actor, id, { summary, withDeps: with_deps, selfReview: self_review })),
  );

  server.registerTool(
    'add',
    {
      description: 'Propose a task; it stays a draft until a human approves it.',
      inputSchema: {
        title: z.string().min(1).describe('What the task is'),
        description: z.string().optional(),
        parent: idSchema.optional().describe('Parent task id'),
        after: z.array(idSchema).optional().describe('Task ids this one waits for'),
        files: filesSchema.describe('Files this task will touch'),
        accept: acceptSchema,
      },
    },
    ({ title, description, parent, after, files, accept }) =>
      guard(() =>
        engine.createTask(actor, {
          title,
          description,
          parentId: parent,
          files,
          dependsOn: after,
          contract: { acceptance: accept ?? [] },
        }),
      ),
  );

  server.registerTool(
    'reviews',
    {
      description: 'Work submitted by other agents that you may review: tasks whose review policy is peer, not escalated, and that you did not touch.',
      inputSchema: {},
    },
    () => guard(() => engine.reviewQueue(actor)),
  );

  server.registerTool(
    'review',
    {
      description:
        'Decide on another agent\'s work (approve makes it done, reject sends it back). Only for tasks listed by `reviews`. A comment is required. A human can always overrule.',
      inputSchema: {
        id: idSchema,
        decision: z.enum(['approve', 'reject']),
        comment: z.string().min(1).describe('What you checked and what you found'),
      },
    },
    ({ id, decision, comment }) => guard(() => engine.reviewTask(actor, id, decision, comment)),
  );

  return server;
}

/**
 * Start the stdio server. The process is the server: there is no daemon, and the
 * tool surface is the agent operations in `MCP_TOOLS`.
 */
export async function startMcpServer(
  env: NodeJS.ProcessEnv = process.env,
  cwd: string = process.cwd(),
): Promise<void> {
  const actor = resolveMcpActor(env);
  const loc = locate(cwd, env);
  const db = openDb(loc.dbPath);
  const server = createMcpServer({ engine: new Engine(db), actor, worktreeRoot: loc.worktreeRoot });
  await server.connect(new StdioServerTransport());
}
