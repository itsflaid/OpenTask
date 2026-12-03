// Mirror the developer skills from .claude/skills to .agents/skills, so Claude Code,
// OpenCode, Codex, Gemini CLI and Antigravity all see the same dev-* skills.
// tests/skills.test.ts fails if the two folders drift.
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import path from 'node:path';

const from = '.claude/skills';
const to = '.agents/skills';
mkdirSync(to, { recursive: true });
for (const e of readdirSync(from, { withFileTypes: true })) {
  if (!e.isDirectory() || !e.name.startsWith('dev-') || !existsSync(path.join(from, e.name, 'SKILL.md'))) continue;
  rmSync(path.join(to, e.name), { recursive: true, force: true });
  cpSync(path.join(from, e.name), path.join(to, e.name), { recursive: true });
  console.log(`synced ${e.name}`);
}
