import type { StatementResult } from '../../../shared/billing/rate/rate-statement.ts';

/**
 * A copy's credit lines against what the credits can give now: a line takes at most what is open, and a credit
 * that is revoked or spent elsewhere since gives nothing, so the copy's total rises by what is no longer covered.
 * `open` is each credit's balance now plus what the source held of it; the balances left follow from it.
 */
export function refitCredits(
  result: StatementResult,
  open: ReadonlyMap<string, number>,
): StatementResult {
  const room = new Map(open);
  const lines: StatementResult['lines'] = [];
  for (const l of result.lines) {
    if (l.kind !== 'credit' || !l.creditId) {
      lines.push(l);
      continue;
    }
    const take = Math.min(-l.amountMinor, room.get(l.creditId) ?? 0);
    room.set(l.creditId, (room.get(l.creditId) ?? 0) - take);
    if (take > 0) lines.push({ ...l, amountMinor: -take });
  }
  const creditsMinor = lines.reduce((n, l) => (l.kind === 'credit' ? n + l.amountMinor : n), 0);
  const ids = result.lines.flatMap((l) => (l.kind === 'credit' && l.creditId ? [l.creditId] : []));
  return {
    ...result,
    lines,
    creditsMinor,
    total: result.subtotalMinor + creditsMinor,
    evidence: {
      ...result.evidence,
      creditsLeft: [...new Set(ids)].map((id) => ({ id, amountMinor: room.get(id) ?? 0 })),
    },
  };
}
