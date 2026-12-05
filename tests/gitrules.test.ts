import { describe, expect, it } from 'vitest';
import { branchFromTitle, checkBranch, checkCommitMessage, subjectOf } from '../src/cli/gitrules.js';

const problems = (m: string, agent: string | null = 'opencode#1'): string[] => checkCommitMessage(m, agent).problems;

describe('commit subjects', () => {
  it('accepts plain subjects, including ones that mention providers or issues', () => {
    for (const s of [
      'Add cart schema',
      'fix: clear the cart when the session ends',
      'feat(api): add Claude provider support',
      'Handle codex output in the parser',
      'Close #12 by validating the email',
      'Bump boot 3 timeout',
      'Use agent identity from the environment',
    ]) {
      expect(problems(s), s).toEqual([]);
    }
  });

  it('refuses a task id in the subject and suggests where it goes instead', () => {
    for (const s of ['OT-2 add cart schema', '[OT-2] add cart schema', 'add cart schema (OT-2)', 'add cart schema ot_2', 'task 2: add cart schema', 'Add cart schema OT2']) {
      const r = checkCommitMessage(s, null);
      expect(r.problems[0], s).toMatch(/mentions a task/);
      expect(r.suggestion, s).toBe('add cart schema'.replace(/^a/, (c) => (s.startsWith('Add') ? 'A' : c)));
      expect(r.trailers[0], s).toBe('Task: OT-2');
    }
  });

  it('refuses an agent name in the subject, including the current agent', () => {
    for (const s of ['opencode#1: add cart schema', 'add cart schema [oc1]', 'oc2 add cart schema', 'claude@2 add cart schema', 'add cart schema by agent-3']) {
      const r = checkCommitMessage(s, null);
      expect(r.problems[0], s).toMatch(/names an agent/);
      expect(r.suggestion, s).toBe('add cart schema');
    }
    const mine = checkCommitMessage('add cart schema (worker-7)', 'worker-7');
    expect(mine.problems[0]).toMatch(/names an agent \(worker-7\)/);
    expect(mine.suggestion).toBe('add cart schema');
    expect(mine.trailers).toEqual(['Agent: worker-7']);
  });

  it('reports both at once, with trailers for the body', () => {
    const r = checkCommitMessage('opencode#1 OT-4: add cart', null);
    expect(r.problems).toHaveLength(2);
    expect(r.trailers.sort()).toEqual(['Agent: opencode#1', 'Task: OT-4']);
    expect(r.suggestion).toBe('add cart');
  });

  it('allows the task and the agent in the body, only the subject counts', () => {
    expect(problems('Add cart schema\n\nTask: OT-2\nAgent: opencode#1')).toEqual([]);
  });

  it('keeps the subject short', () => {
    expect(problems('x'.repeat(72))).toEqual([]);
    expect(problems('x'.repeat(73))[0]).toMatch(/73 characters/);
  });

  it('ignores comment lines, empty messages and messages git wrote itself', () => {
    expect(subjectOf('# a comment\n\nAdd cart\n')).toBe('Add cart');
    expect(problems('')).toEqual([]);
    expect(problems("Merge branch 'ot-3' into main")).toEqual([]);
    expect(problems('Revert "OT-3 add cart"')).toEqual([]);
    expect(problems('fixup! add cart')).toEqual([]);
  });

  it('is not fooled by case, and does not treat words that merely contain a pattern as a match', () => {
    expect(problems('ADD CART OT-9')).toHaveLength(1);
    expect(problems('Tweak the robot-3d model')).toEqual([]);
    expect(problems('Support foot-2 sizes')).toEqual([]);
  });
});

describe('branch names', () => {
  it('accepts plain names', () => {
    for (const b of ['main', 'feat/cart-api', 'fix/login-redirect', 'docs/readme', 'release-0.2', 'HEAD', 'feat/claude-provider', 'feat/oc-tracing']) {
      expect(checkBranch(b, 'opencode#1'), b).toEqual([]);
    }
  });

  it('refuses task ids and agents', () => {
    for (const b of ['ot-3', 'feat/ot-3-cart', 'OT-12/cart', 'work/ot_4', 'opencode-1/cart', 'feat/oc1-cart', 'claude/cart-api', 'feat/codex2']) {
      expect(checkBranch(b, null), b).not.toEqual([]);
    }
    expect(checkBranch('feat/worker-7-cart', 'worker-7')[0]).toMatch(/names an agent/);
  });
});

describe('branchFromTitle', () => {
  it('makes a plain, short name', () => {
    expect(branchFromTitle('Cart API')).toBe('feat/cart-api');
    expect(branchFromTitle('  Fix: login redirect!! ')).toBe('feat/fix-login-redirect');
    expect(branchFromTitle('Café menu — tampilan baru')).toBe('feat/cafe-menu-tampilan-baru');
    expect(branchFromTitle('???')).toBe('feat/work');
    expect(branchFromTitle('a'.repeat(100)).length).toBeLessThanOrEqual('feat/'.length + 40);
    expect(checkBranch(branchFromTitle('Cart API'), null)).toEqual([]);
  });
});
