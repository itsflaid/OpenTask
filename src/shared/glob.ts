/**
 * File-scope helpers for advisory claims.
 *
 * Rule of this module: a false positive (reporting an overlap that is not real) is acceptable,
 * a false negative (missing a real overlap) is not. When unsure, say "overlap".
 */

const GLOB_CHARS = /[*?[\]{}]/;

/** Repo-relative, forward slashes, no leading "./" or "/". A trailing "/" means "everything below". */
export function normalizePattern(pattern: string): string {
  let s = pattern.trim().replace(/\\/g, '/');
  s = s.replace(/\/{2,}/g, '/').replace(/^\.\//, '').replace(/^\//, '');
  if (s === '') throw new Error('empty file pattern');
  if (s.endsWith('/')) s += '**';
  return s;
}

interface Parsed {
  /** Leading segments without glob characters. */
  prefix: string[];
  /** Exact number of segments a match has, or null when it can vary. */
  fixedDepth: number | null;
  /** Fewest segments a matching file path can have. */
  minFileDepth: number;
}

function parse(pattern: string): Parsed {
  const segs = normalizePattern(pattern).split('/');
  const firstGlob = segs.findIndex((s) => GLOB_CHARS.test(s));
  const hasGlob = firstGlob !== -1;
  const prefix = hasGlob ? segs.slice(0, firstGlob) : segs;
  const hasBrace = pattern.includes('{');
  const hasStarStar = segs.includes('**');
  // A plain path may name a directory, so it can match anything below it.
  const fixedDepth = hasGlob && !hasStarStar && !hasBrace ? segs.length : null;
  const nonStarStar = segs.filter((s) => s !== '**').length;
  const minFileDepth = hasBrace ? 1 : nonStarStar + (segs[segs.length - 1] === '**' ? 1 : 0);
  return { prefix, fixedDepth, minFileDepth };
}

function prefixesRelated(a: string[], b: string[]): boolean {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i]) return false;
  return true;
}

/** True when the two patterns could match a common file. Conservative. */
export function scopesOverlap(a: string, b: string): boolean {
  const A = parse(a);
  const B = parse(b);
  if (!prefixesRelated(A.prefix, B.prefix)) return false;
  if (A.fixedDepth !== null && B.minFileDepth > A.fixedDepth) return false;
  if (B.fixedDepth !== null && A.minFileDepth > B.fixedDepth) return false;
  return true;
}

const REGEX_SPECIAL = /[.+^$|()\\]/g;

function escapeRegex(s: string): string {
  return s.replace(REGEX_SPECIAL, '\\$&').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
}

/** Convert a glob body to regular expression source. `**` crosses directories. */
function scan(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '*') {
      if (s[i + 1] === '*') {
        if (s[i + 2] === '/') {
          out += '(?:.*/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (c === '?') {
      out += '[^/]';
    } else if (c === '{') {
      const end = s.indexOf('}', i);
      if (end !== -1) {
        const alts = s
          .slice(i + 1, end)
          .split(',')
          .map((a) => scan(a.trim()));
        out += `(?:${alts.join('|')})`;
        i = end;
      } else {
        out += escapeRegex(c ?? '');
      }
    } else {
      out += escapeRegex(c ?? '');
    }
  }
  return out;
}

function globToRegex(pattern: string): RegExp {
  return new RegExp(`^${scan(pattern)}$`);
}

/**
 * True when `file` (repo-relative) is inside `pattern`. A plain path matches itself and
 * anything below it, like `normalizePattern`. Conservative for the pre-commit hook:
 * a false positive blocks a commit, a false negative lets an out-of-scope edit through.
 */
export function matchesScope(file: string, pattern: string): boolean {
  const f = normalizePattern(file);
  const p = normalizePattern(pattern);
  if (!GLOB_CHARS.test(p)) return f === p || f.startsWith(`${p}/`);
  return globToRegex(p).test(f);
}
