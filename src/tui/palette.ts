import { agentColor, getTheme } from '../theme/index.js';

/** The colors the board may ask for. Same roles as the CLI theme (docs/DESIGN-TUI.md). */
export type Role =
  | 'fg'
  | 'dim'
  | 'muted'
  | 'accent'
  | 'info'
  | 'ok'
  | 'warn'
  | 'err'
  | 'line'
  | 'selection'
  | 'deep'
  | `agent:${string}`;

export interface Palette {
  /** False under NO_COLOR: the board then relies on glyphs, words and inverse video only. */
  enabled: boolean;
  /** A hex color for a role, or undefined when colors are off. */
  color(role: Role | undefined): string | undefined;
}

export function makePalette(env: NodeJS.ProcessEnv = process.env): Palette {
  const theme = getTheme();
  const enabled = !env.NO_COLOR;
  return {
    enabled,
    color(role) {
      if (!enabled || !role) return undefined;
      if (role.startsWith('agent:')) return agentColor(theme, role.slice('agent:'.length));
      return theme[role as Exclude<Role, `agent:${string}`>];
    },
  };
}
