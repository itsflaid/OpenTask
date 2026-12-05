import { OpenTaskError } from '../shared/errors.js';

const UNIT_SEC: Record<string, number> = { s: 1, m: 60, h: 3600, d: 86_400, w: 604_800 };

function localMidnight(now: number): Date {
  const d = new Date(now * 1000);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

/**
 * A point in time for `--since` and `--until`, as epoch seconds.
 * Accepts "90s", "30m", "2h", "3d", "1w" (that long ago), "today", "yesterday",
 * "2026-12-04" and "2026-12-04 17:30" (local time).
 */
export function parseWhen(raw: string, now: number): number {
  const text = raw.trim().toLowerCase();
  const bad = (): never => {
    throw new OpenTaskError('E_INVALID_INPUT', `"${raw}" is not a time (use 2h, 3d, today, yesterday, 2026-12-04 or "2026-12-04 17:30")`);
  };
  if (text === 'today') return Math.floor(localMidnight(now).getTime() / 1000);
  if (text === 'yesterday') {
    const d = localMidnight(now);
    d.setDate(d.getDate() - 1);
    return Math.floor(d.getTime() / 1000);
  }
  const ago = /^(\d+)\s*([smhdw])$/.exec(text);
  if (ago) return now - Number(ago[1]) * (UNIT_SEC[ago[2] as string] as number);
  const date = /^(\d{4})-(\d{2})-(\d{2})(?:[t ](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(text);
  if (!date) return bad();
  const [y, mo, d, h, mi, s] = date.slice(1).map((x) => (x === undefined ? 0 : Number(x))) as [number, number, number, number, number, number];
  const at = new Date(y, mo - 1, d, h, mi, s);
  if (Number.isNaN(at.getTime()) || at.getMonth() !== mo - 1 || at.getDate() !== d) return bad();
  return Math.floor(at.getTime() / 1000);
}
