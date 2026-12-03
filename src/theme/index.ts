import { MOCHA } from './mocha.js';

/**
 * Semantic colors. Code never uses a palette color directly: it asks for a role.
 * A second theme is a second object with the same keys. See docs/DESIGN-TUI.md.
 */
export interface Theme {
  name: string;
  /** Background of the whole screen and of raised panels. */
  bg: string;
  deep: string;
  line: string;
  selection: string;
  /** Text, from strongest to weakest. */
  fg: string;
  dim: string;
  muted: string;
  /** The one brand color: panel titles, selection marker, ready tasks. */
  accent: string;
  /** Status colors. Used only to mean what they mean. */
  info: string;
  ok: string;
  warn: string;
  err: string;
  /** One color per agent provider. */
  agentOpencode: string;
  agentClaude: string;
  agentOther: string;
}

export const mochaTheme: Theme = {
  name: 'catppuccin-mocha',
  bg: MOCHA.base,
  deep: MOCHA.mantle,
  line: MOCHA.surface1,
  selection: MOCHA.surface0,
  fg: MOCHA.text,
  dim: MOCHA.subtext0,
  muted: MOCHA.overlay1,
  accent: MOCHA.mauve,
  info: MOCHA.blue,
  ok: MOCHA.green,
  warn: MOCHA.yellow,
  err: MOCHA.red,
  agentOpencode: MOCHA.teal,
  agentClaude: MOCHA.peach,
  agentOther: MOCHA.lavender,
};

export function getTheme(): Theme {
  return mochaTheme;
}

export function agentColor(theme: Theme, agentId: string): string {
  const id = agentId.toLowerCase();
  if (id.startsWith('opencode')) return theme.agentOpencode;
  if (id.startsWith('claude')) return theme.agentClaude;
  return theme.agentOther;
}
