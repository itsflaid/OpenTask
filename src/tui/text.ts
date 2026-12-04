/** Small text helpers. Widths are counted in code points; the board only draws single-width glyphs itself. */

const len = (s: string): number => [...s].length;

/** Word-wrap `text` to `width` columns. Keeps explicit newlines and splits words longer than a line. */
export function wrap(text: string, width: number): string[] {
  const w = Math.max(4, Math.floor(width));
  const out: string[] = [];
  for (const para of text.split('\n')) {
    if (para.trim() === '') {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of para.split(/\s+/).filter(Boolean)) {
      let rest = word;
      while (len(rest) > w) {
        if (line) {
          out.push(line);
          line = '';
        }
        const chars = [...rest];
        out.push(chars.slice(0, w).join(''));
        rest = chars.slice(w).join('');
      }
      if (!line) line = rest;
      else if (len(line) + 1 + len(rest) <= w) line += ` ${rest}`;
      else {
        out.push(line);
        line = rest;
      }
    }
    if (line) out.push(line);
  }
  return out;
}

/** Cut to `n` columns, ending in `ellipsis` when something was removed. */
export function clip(s: string, n: number, ellipsis = '…'): string {
  const chars = [...s];
  if (chars.length <= n) return s;
  const keep = Math.max(0, n - len(ellipsis));
  return chars.slice(0, keep).join('') + ellipsis;
}

export function fmtAgo(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  if (s < 60) return 'just now';
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m ago`;
  const h = Math.floor(m / 60);
  if (h < 48) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

export function clamp(n: number, lo: number, hi: number): number {
  return Math.min(Math.max(n, lo), Math.max(lo, hi));
}
