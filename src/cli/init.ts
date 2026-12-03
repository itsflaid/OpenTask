import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AGENTS_BLOCK, BLOCK_BEGIN, BLOCK_END } from './agents-block.js';

/** Add or refresh the OpenTask block in a markdown file. Text outside the markers is never touched. */
export function upsertAgentsBlock(file: string): 'created' | 'updated' | 'appended' {
  if (!existsSync(file)) {
    writeFileSync(file, AGENTS_BLOCK);
    return 'created';
  }
  const text = readFileSync(file, 'utf8');
  const start = text.indexOf(BLOCK_BEGIN);
  const end = text.indexOf(BLOCK_END);
  if (start !== -1 && end > start) {
    const after = text.slice(end + BLOCK_END.length).replace(/^\r?\n/, '');
    writeFileSync(file, text.slice(0, start) + AGENTS_BLOCK + after);
    return 'updated';
  }
  const sep = text.endsWith('\n') ? '\n' : '\n\n';
  writeFileSync(file, text + sep + AGENTS_BLOCK);
  return 'appended';
}

/** Where the packaged agent skills live. Works from src/cli and from dist/cli. */
export function packagedSkillsDir(): string {
  return fileURLToPath(new URL('../../skills/', import.meta.url));
}

export type SkillsTarget = 'claude' | 'agents' | 'both';

/** Folders each target writes to. `.claude/skills` is read by Claude Code and OpenCode;
 *  `.agents/skills` by OpenCode, Codex, Gemini CLI and Antigravity. */
export const SKILL_DIRS: Record<Exclude<SkillsTarget, 'both'>, string> = {
  claude: path.join('.claude', 'skills'),
  agents: path.join('.agents', 'skills'),
};

export interface InstalledSkills {
  installed: string[];
  skipped: string[];
  dirs: string[];
}

/** Copy the packaged agent skills into the skill folders of the chosen agents. Existing skills are kept unless `force`. */
export function installSkills(
  root: string,
  opts: { force?: boolean; from?: string; target?: SkillsTarget } = {},
): InstalledSkills {
  const from = opts.from ?? packagedSkillsDir();
  const target = opts.target ?? 'both';
  const keys = target === 'both' ? (['claude', 'agents'] as const) : ([target] as const);
  const result: InstalledSkills = { installed: [], skipped: [], dirs: [] };
  if (!existsSync(from)) return result;
  const names = readdirSync(from, { withFileTypes: true })
    .filter((e) => e.isDirectory() && existsSync(path.join(from, e.name, 'SKILL.md')))
    .map((e) => e.name);

  for (const key of keys) {
    const to = path.join(root, SKILL_DIRS[key]);
    result.dirs.push(SKILL_DIRS[key]);
    mkdirSync(to, { recursive: true });
    for (const name of names) {
      const dest = path.join(to, name);
      const label = `${SKILL_DIRS[key]}/${name}`;
      if (existsSync(dest) && !opts.force) {
        result.skipped.push(label);
        continue;
      }
      cpSync(path.join(from, name), dest, { recursive: true });
      result.installed.push(label);
    }
  }
  return result;
}
