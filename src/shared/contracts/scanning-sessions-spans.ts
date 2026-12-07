import { z } from 'zod';

export const DateKeySchema = z.string().refine((v) => {
  const [y = 0, m = 0, d = 0] = v.split('-').map(Number);
  const date = new Date(Date.UTC(y, m - 1, d));
  return /^\d{4}-\d{2}-\d{2}$/.test(v) && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}, 'Use a date like 2026-12-25.');
const minutesOf = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
/** Sorted by start, none overlapping (an end at or before its start runs past midnight). */
export function orderedSpans(spans: string[]): boolean {
  let prevEnd = -1;
  for (const s of spans) {
    const start = minutesOf(s);
    const end = minutesOf(s.slice(6));
    if (start < prevEnd) return false;
    prevEnd = end <= start ? end + 1440 : end;
  }
  return true;
}
