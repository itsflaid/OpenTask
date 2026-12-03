import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { TSX_LOADER } from './helpers/tsx.js';

const cli = path.resolve('src/cli/index.ts');

function skillDirs(root: string): string[] {
  return readdirSync(root, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(path.join(root, e.name, 'SKILL.md')))
    .map((e) => e.name)
    .sort();
}

function frontmatter(text: string): Record<string, string> {
  const m = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!m) return {};
  const out: Record<string, string> = {};
  for (const line of (m[1] ?? '').split('\n')) {
    const kv = /^([a-z-]+):\s*(.*)$/.exec(line);
    if (kv) out[kv[1] as string] = kv[2] as string;
  }
  return out;
}

/** Command names that really exist, read from the CLI's own help output. */
function realCommands(): { top: Set<string>; agent: Set<string> } {
  const help = (args: string[]): Set<string> => {
    const r = spawnSync(process.execPath, ['--import', TSX_LOADER, cli, ...args, '--help'], { encoding: 'utf8' });
    const names = new Set<string>();
    let inCommands = false;
    for (const line of r.stdout.split('\n')) {
      if (/^Commands:/.test(line)) {
        inCommands = true;
        continue;
      }
      if (inCommands && /^\S/.test(line)) break;
      const m = /^ {2}([a-z][a-z|-]*)/.exec(line);
      if (inCommands && m) for (const n of (m[1] as string).split('|')) names.add(n);
    }
    return names;
  };
  return { top: help([]), agent: help(['agent']) };
}

const SHIPPED = skillDirs('skills');
const DEV = skillDirs('.claude/skills');

describe.each([
  ['skills', SHIPPED],
  ['.claude/skills', DEV],
])('%s', (root, names) => {
  it('has at least one skill', () => {
    expect(names.length).toBeGreaterThan(0);
  });

  it.each(names)('%s has valid frontmatter and a sensible size', (name) => {
    const text = readFileSync(path.join(root, name, 'SKILL.md'), 'utf8');
    const fm = frontmatter(text);
    expect(fm.name, 'name matches its folder').toBe(name);
    expect(name).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
    expect(name.length).toBeLessThanOrEqual(64);
    expect((fm.description ?? '').length, 'description present').toBeGreaterThan(20);
    expect((fm.description ?? '').length, 'description is not too long').toBeLessThanOrEqual(1024);
    expect(text.split('\n').length, 'under 500 lines').toBeLessThan(500);
  });
});

// `opentask init` also installs the shipped skills into both folders in this repo; only dev-* are mirrored by hand.
const DEV_ONLY = DEV.filter((n) => n.startsWith('dev-'));

describe('dev skills are mirrored for agents that read .agents/skills', () => {
  it('has the same dev skills in both folders', () => {
    expect(skillDirs('.agents/skills').filter((n) => n.startsWith('dev-'))).toEqual(DEV_ONLY);
  });
  it.each(DEV_ONLY)('%s is identical in both folders', (name) => {
    expect(readFileSync(`.agents/skills/${name}/SKILL.md`, 'utf8')).toBe(readFileSync(`.claude/skills/${name}/SKILL.md`, 'utf8'));
  });
});

describe('shipped skills only mention commands that exist', () => {
  const real = realCommands();
  const files = [...SHIPPED.map((n) => `skills/${n}/SKILL.md`), 'templates/agents-block.md'];

  it('read the real command list', () => {
    expect(real.top.has('init')).toBe(true);
    expect(real.agent.has('claim')).toBe(true);
  });

  it.each(files)('%s', (file) => {
    const text = readFileSync(file, 'utf8');
    const bad: string[] = [];
    for (const m of text.matchAll(/\bopentask (agent )?([a-z][a-z-]*)/g)) {
      const isAgent = Boolean(m[1]);
      const name = m[2] as string;
      const known = isAgent ? real.agent : real.top;
      if (!known.has(name)) bad.push(`${isAgent ? 'agent ' : ''}${name}`);
    }
    expect(bad, `unknown commands in ${file}`).toEqual([]);
  });
});
