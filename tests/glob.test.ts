import { describe, expect, it } from 'vitest';
import { normalizePattern, scopesOverlap } from '../src/shared/glob.js';

describe('normalizePattern', () => {
  it('cleans separators and leading dots', () => {
    expect(normalizePattern('./src\\api//auth.ts')).toBe('src/api/auth.ts');
    expect(normalizePattern('/src/x.ts')).toBe('src/x.ts');
  });
  it('turns a trailing slash into a recursive glob', () => {
    expect(normalizePattern('src/api/')).toBe('src/api/**');
  });
  it('rejects empty patterns', () => {
    expect(() => normalizePattern('  ')).toThrow();
  });
});

describe('scopesOverlap', () => {
  const overlap: Array<[string, string]> = [
    ['src/api/**', 'src/api/auth.ts'],
    ['src/api/auth.ts', 'src/api/**'],
    ['src/**', 'src/api/**'],
    ['src/api', 'src/api/auth.ts'], // a plain directory name covers what is inside
    ['**/*.ts', 'src/api/auth.ts'],
    ['src/*.ts', 'src/a.ts'],
    ['src/**', 'src/**'],
    ['src/{a,b}.ts', 'src/a.ts'],
    ['**', 'anything/at/all.md'],
  ];
  const separate: Array<[string, string]> = [
    ['src/api/**', 'src/ui/**'],
    ['db/**', 'src/**'],
    ['src/a.ts', 'src/b.ts'],
    ['src/*.ts', 'src/api/deep/x.ts'], // one level only, the other is three levels deep
    ['tests/**', 'src/tests/**'],
  ];

  it.each(overlap)('%s overlaps %s', (a, b) => {
    expect(scopesOverlap(a, b)).toBe(true);
  });
  it.each(separate)('%s does not overlap %s', (a, b) => {
    expect(scopesOverlap(a, b)).toBe(false);
  });
  it('is symmetric', () => {
    for (const [a, b] of [...overlap, ...separate]) expect(scopesOverlap(a, b)).toBe(scopesOverlap(b, a));
  });
});
