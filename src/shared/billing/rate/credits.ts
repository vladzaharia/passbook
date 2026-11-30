import type { Credit, RateLine } from './types.ts';

/** D10: credits apply after the cap, oldest first, never below zero; what is left carries over. Expired ones are skipped. */
export const applyCredits = (
  credits: readonly Credit[],
  totalMinor: number,
  at?: number,
): { lines: RateLine[]; left: { id: string; amountMinor: number }[] } => {
  if (at === undefined && credits.some((c) => c.expiresAt !== null)) {
    throw new RangeError('a credit with an expiry needs the rating time');
  }
  const order = [...credits].sort(
    (a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  );
  let due = Math.max(totalMinor, 0);
  const lines: RateLine[] = [];
  const left: { id: string; amountMinor: number }[] = [];
  for (const c of order) {
    if (!Number.isSafeInteger(c.amountMinor) || c.amountMinor < 0) throw new RangeError('credit');
    if (c.expiresAt !== null && at !== undefined && c.expiresAt <= at) continue;
    const use = Math.min(c.amountMinor, due);
    due -= use;
    if (use) lines.push({ kind: 'credit', amountMinor: -use, timing: 'arrears', creditId: c.id });
    if (c.amountMinor - use) left.push({ id: c.id, amountMinor: c.amountMinor - use });
  }
  return { lines, left };
};
