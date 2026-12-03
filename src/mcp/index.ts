/**
 * Milestone V0.2: a thin MCP adapter over the engine. It exposes the agent surface only,
 * so an agent connected through MCP has no tool that can approve or cancel work.
 * Spec: docs/MCP-SPEC.md
 */
export const MCP_TOOLS = [
  'ready',
  'mine',
  'show',
  'claim',
  'note',
  'release',
  'block',
  'submit',
  'add',
] as const;

export function startMcpServer(): never {
  throw new Error('The MCP server is not implemented yet (milestone V0.2). See docs/MCP-SPEC.md.');
}
