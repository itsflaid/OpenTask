/**
 * Git conventions OpenTask asks agents to follow (ADR 0015): commit and branch names read
 * like a person wrote them. The task and the agent are recorded by OpenTask itself, so they
 * stay out of subjects and branch names; they may appear in the commit body as trailers.
 * Pure functions: the hook and `doctor` call them, nothing here touches git.
 */

export const MAX_SUBJECT = 72;

/** "OT-3", "ot_3", "OT3", "task 3", "task #3". A bare "#3" is a normal issue reference and is allowed. */
const TASK_REF = /\b(?:OT[-_]?\d+|task\s*#?\d+)\b/gi;

const PROVIDERS = 'opencode|claude|codex|gemini|antigravity|cursor|copilot|agent';
/** "opencode#1", "claude@2", "oc1", "oc-2", "agent-3". Bare provider names are fine ("Add Claude support"). */
const AGENT_REF = new RegExp(`\\b(?:(?:${PROVIDERS})[#@]\\d+|oc[-_]?\\d+|agent[-_]\\d+)\\b`, 'gi');

const escapeRe = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

export interface MessageCheck {
  subject: string;
  problems: string[];
  /** The subject without the task and agent references, ready to paste. */
  suggestion: string;
  /** Trailers to put in the body instead. */
  trailers: string[];
}

function unique(items: string[]): string[] {
  return [...new Set(items)];
}

function agentPattern(agentId: string | null | undefined): RegExp[] {
  const out = [AGENT_REF];
  if (agentId && agentId.length >= 3) out.push(new RegExp(`(?<![\\w])${escapeRe(agentId)}(?![\\w])`, 'gi'));
  return out;
}

/** The first line of a commit message that is not a comment. */
export function subjectOf(message: string): string {
  for (const raw of message.split(/\r?\n/)) {
    const line = raw.trim();
    if (line && !line.startsWith('#')) return line;
  }
  return '';
}

function tidy(text: string): string {
  return text
    .replace(/[\[(]\s*[\])]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
    .replace(/\s+(?:by|from|for|via)$/i, '')
    .replace(/^[\s:;,\-–—]+|[\s:;,\-–—]+$/g, '')
    .replace(/\(\s+/g, '(')
    .replace(/\s+\)/g, ')');
}

/** Git writes some subjects itself; leave them alone. */
const GENERATED = /^(?:Merge\b|Revert\b|fixup!|squash!|amend!)/;

export function checkCommitMessage(message: string, agentId?: string | null): MessageCheck {
  const subject = subjectOf(message);
  const problems: string[] = [];
  const trailers: string[] = [];
  let suggestion = subject;
  if (!subject || GENERATED.test(subject)) return { subject, problems, suggestion, trailers };

  const tasks = unique([...subject.matchAll(TASK_REF)].map((m) => m[0]));
  if (tasks.length) {
    problems.push(`the subject mentions a task (${tasks.join(', ')})`);
    trailers.push(...tasks.map((t) => `Task: ${/^task/i.test(t) ? t.replace(/\D+/g, 'OT-') : t.toUpperCase().replace(/^OT_?(\d)/, 'OT-$1').replace(/^OT_/, 'OT-')}`));
    suggestion = suggestion.replace(TASK_REF, '');
  }
  const agents: string[] = [];
  for (const re of agentPattern(agentId)) {
    for (const m of subject.matchAll(re)) agents.push(m[0]);
    suggestion = suggestion.replace(re, '');
  }
  if (agents.length) {
    problems.push(`the subject names an agent (${unique(agents).join(', ')})`);
    trailers.push(...unique(agents).map((a) => `Agent: ${a}`));
  }
  suggestion = tidy(suggestion);
  if (subject.length > MAX_SUBJECT) problems.push(`the subject is ${subject.length} characters; keep it to ${MAX_SUBJECT} or fewer`);
  return { subject, problems, suggestion, trailers: unique(trailers) };
}

/** A branch name with a task id or an agent in it. Empty array means it is fine. */
export function checkBranch(branch: string, agentId?: string | null): string[] {
  if (!branch || branch === 'HEAD') return [];
  const problems: string[] = [];
  const tasks = unique([...branch.matchAll(/(?<![a-z0-9])(?:ot[-_/]?\d+)(?![a-z0-9])/gi)].map((m) => m[0]));
  if (tasks.length) problems.push(`the branch name contains a task id (${tasks.join(', ')})`);
  const agentish = new RegExp(`(?<![a-z0-9])(?:(?:${PROVIDERS})[-_#@/]?\\d+|oc[-_]?\\d+)(?![a-z0-9])|^(?:${PROVIDERS})/`, 'gi');
  const names = unique([...branch.matchAll(agentish)].map((m) => m[0]));
  if (agentId && agentId.length >= 3 && new RegExp(`(?<![a-z0-9])${escapeRe(agentId.toLowerCase())}(?![a-z0-9])`).test(branch.toLowerCase())) names.push(agentId);
  if (names.length) problems.push(`the branch name names an agent (${unique(names).join(', ')})`);
  return problems;
}

/** "Add cart page!" becomes "feat/add-cart-page": a plain branch name from a task title. */
export function branchFromTitle(title: string, prefix = 'feat'): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return `${prefix}/${slug || 'work'}`;
}
