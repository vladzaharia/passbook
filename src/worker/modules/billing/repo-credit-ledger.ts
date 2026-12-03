import type { StatementResult } from '../../../shared/billing/rate/rate-statement.ts';
import type { GrantCond } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';

export interface CreditChange {
  id: string;
  /** What the credit has in the table now: the compare-and-set value. */
  from: number;
  to: number;
}

/**
 * Moves each credit from what the rater read to what it leaves (M1). The update matches only while the credit still
 * holds `from`, one row exactly, so a statement that lost a race for the same credit aborts its whole batch
 * (`STATEMENT_CONFLICT`) and the retry reads again. The table's check keeps a balance between zero and the credit.
 */
export function reserveCredits(
  g: Grant,
  changes: readonly CreditChange[],
  now: number,
  gate: GrantCond[],
  orgId?: string,
): void {
  for (const c of changes)
    g.update('billing_credits', {
      set: { remaining_minor: c.to, updated_at: now },
      where: { id: c.id, remaining_minor: c.from, ...(orgId ? { org_id: orgId } : {}) },
      require: 'one',
      when: gate,
    });
}

/** What a rating's credit lines spend, per credit. */
export function creditsApplied(result: StatementResult): Map<string, number> {
  const used = new Map<string, number>();
  for (const l of result.lines)
    if (l.kind === 'credit' && l.creditId)
      used.set(l.creditId, (used.get(l.creditId) ?? 0) - l.amountMinor);
  return used;
}

/** What a new statement's credit lines spend: each credit's balance read (spent plus left) down to what is left. */
export function creditsSpent(result: StatementResult): CreditChange[] {
  const left = new Map(result.evidence.creditsLeft.map((c) => [c.id, c.amountMinor]));
  return [...creditsApplied(result)].map(([id, spent]) => {
    const rest = left.get(id) ?? 0;
    return { id, from: spent + rest, to: rest };
  });
}

/** Writes one `applied` row per credit the revision spends, beside the compare-and-set on the balance. */
export function insertApplications(
  g: Grant,
  a: {
    statementId: string;
    revision: number;
    result: StatementResult;
    now: number;
    gate: GrantCond[];
    newId: () => string;
    orgId?: string;
  },
): void {
  for (const [creditId, spent] of creditsApplied(a.result)) {
    if (spent <= 0) continue;
    const cols = [
      'id',
      'credit_id',
      'statement_id',
      'statement_revision',
      'amount_minor',
      'applied_at',
    ];
    const vals = [a.newId(), creditId, a.statementId, a.revision, spent, a.now];
    g.insertSelect(
      'billing_credit_applications',
      a.orgId ? [...cols, 'org_id'] : cols,
      a.orgId ? [...vals, a.orgId] : vals,
      { when: a.gate },
    );
  }
}

/** Marks the applied rows of one revision reversed: by a re-rate (once the statement has moved on) or a void. */
export function reverseApplications(
  g: Grant,
  r: {
    statementId: string;
    revision: number;
    by: 'rerate' | 'void';
    now: number;
    gate: GrantCond[];
    orgId?: string;
  },
): void {
  g.update('billing_credit_applications', {
    set: { state: 'reversed', reversed_at: r.now, reversed_by: r.by },
    where: {
      statement_id: r.statementId,
      statement_revision: r.revision,
      state: 'applied',
      ...(r.orgId ? { org_id: r.orgId } : {}),
    },
    when: r.gate,
  });
}
