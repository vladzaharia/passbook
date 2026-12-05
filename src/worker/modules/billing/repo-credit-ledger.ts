import type { StatementResult } from '../../../shared/billing/rate/rate-statement.ts';
import { exists, type GrantCond, notExists } from '../../platform/authority-cond.ts';
import { isNotNull } from '../../platform/authority-expr.ts';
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
 * (`STATEMENT_CONFLICT`) and the retry reads again. A revoked credit never moves: its balance stays 0. The table's check keeps a balance between zero and the credit.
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
      where: {
        id: c.id,
        remaining_minor: c.from,
        revoked_at: null,
        ...(orgId ? { org_id: orgId } : {}),
      },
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

/** Marks every applied row of the statement reversed, whatever revision holds it: at most one revision is ever applied. */
export function reverseApplications(
  g: Grant,
  r: {
    statementId: string;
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
      state: 'applied',
      ...(r.orgId ? { org_id: r.orgId } : {}),
    },
    when: r.gate,
  });
}

/**
 * A void's reversal and give-back, which must agree: each credit's applied row is reversed only while it holds exactly
 * what is given back (`require: 'one'`), the balance then moves by that amount (compare-and-set), and the batch is
 * refused if any applied row of the statement is left, so the balance never rises without a reversal or the reverse.
 * A credit revoked since rating (`revoked`) has its row reversed with no give-back: its balance stays 0. Each side is
 * guarded in the batch (revoked or not), so a revoke racing the void leaves a row applied and the batch refuses.
 */
export function voidApplications(
  g: Grant,
  v: {
    statementId: string;
    /** One change per unrevoked credit the statement holds: `to - from` is what the credit gets back. */
    giveBack: readonly CreditChange[];
    /** Credits the caller read as revoked: reversed without a give-back. */
    revoked?: readonly string[];
    now: number;
    gate: GrantCond[];
    orgId?: string;
    /** The caller writes the balances itself (one net change per credit): nothing is given back here. */
    keepBalance?: boolean;
  },
): void {
  const reverse = (creditId: string, amount: number | undefined, guard: GrantCond) =>
    g.update('billing_credit_applications', {
      set: { state: 'reversed', reversed_at: v.now, reversed_by: 'void' },
      where: {
        statement_id: v.statementId,
        credit_id: creditId,
        state: 'applied',
        ...(amount === undefined ? {} : { amount_minor: amount }),
        ...(v.orgId ? { org_id: v.orgId } : {}),
      },
      require: 'one',
      when: [...v.gate, guard],
    });
  for (const c of v.giveBack)
    reverse(c.id, c.to - c.from, exists('billing_credits', { id: c.id, revoked_at: null }));
  for (const id of v.revoked ?? [])
    reverse(id, undefined, exists('billing_credits', { id, revoked_at: isNotNull() }));
  if (!v.keepBalance) reserveCredits(g, v.giveBack, v.now, v.gate, v.orgId);
  g.assert(
    'stale',
    [notExists('billing_credit_applications', { statement_id: v.statementId, state: 'applied' })],
    { when: v.gate },
  );
}
