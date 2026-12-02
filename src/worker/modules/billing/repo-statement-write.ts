import type {
  StatementLine,
  StatementResult,
} from '../../../shared/billing/rate/rate-statement.ts';
import type { StatementKind } from '../../../shared/contracts/billing-statements.ts';
import { jobGrant } from '../../platform/authority.ts';
import { exists, type GrantCond } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

/** The days a line covers: advance fees the next period, the rest the period of the statement. */
export interface StatementCovers {
  arrears: readonly [number, number];
  advance: readonly [number, number];
}

export interface NewStatement {
  id: string;
  kind: StatementKind;
  periodKey: string;
  reissue: number;
  replacesId: string | null;
  periodStartMs: number;
  periodEndMs: number;
  timeZone: string;
  zoneFallback: boolean;
  catalogVersion: number;
  result: StatementResult;
  ratingInputHash: string;
  raterVersion: number;
  covers: StatementCovers;
  now: number;
  /** Named only on a platform grant, which supplies no `org_id` of its own. */
  orgId?: string;
}

const LINE_COLUMNS = [
  'id',
  'statement_id',
  'statement_revision',
  'position',
  'kind',
  'timing',
  'plan_id',
  'to_plan_id',
  'addon_id',
  'meter',
  'size_id',
  'quantity',
  'unit_minor',
  'amount_minor',
  'covers_start_ms',
  'covers_end_ms',
  'source_kind',
  'source_id',
  'source_revision',
];

type Scalar = string | number | null;

/** A priced line's amount per unit, when it divides evenly; a rounded or mixed line has none. */
const unitOf = (l: StatementLine): number | null => {
  const q = l.kind === 'adjustment' ? undefined : l.quantity;
  return q && q > 0 && l.amountMinor % q === 0 ? l.amountMinor / q : null;
};

const lineValues = (
  statementId: string,
  revision: number,
  position: number,
  id: string,
  l: StatementLine,
  covers: StatementCovers,
): Scalar[] => {
  const span = l.timing === 'advance' ? covers.advance : covers.arrears;
  const rate = l.kind === 'adjustment' ? null : l;
  const adjustment = l.kind === 'adjustment' ? l : null;
  const creditId = rate?.creditId;
  const source: [Scalar, Scalar, Scalar] = adjustment
    ? ['statement', adjustment.sourceId, adjustment.sourceRevision]
    : creditId
      ? ['credit', creditId, null]
      : [null, null, null];
  return [
    id,
    statementId,
    revision,
    position,
    l.kind,
    l.timing,
    l.plan ?? null,
    rate?.to ?? null,
    l.addonId ?? null,
    l.meter ?? null,
    rate?.size ?? null,
    rate?.quantity ?? null,
    unitOf(l),
    l.amountMinor,
    span[0],
    span[1],
    ...source,
  ];
};

/** Adds the lines of one revision, each only while `gate` holds: a lost CAS leaves none of them behind. */
function addLines(
  g: Grant,
  statementId: string,
  revision: number,
  lines: readonly StatementLine[],
  covers: StatementCovers,
  newId: () => string,
  gate: GrantCond[],
  orgId?: string,
): void {
  lines.forEach((l, position) => {
    const values = lineValues(statementId, revision, position, newId(), l, covers);
    g.insertSelect(
      'billing_statement_lines',
      orgId ? [...LINE_COLUMNS, 'org_id'] : LINE_COLUMNS,
      orgId ? [...values, orgId] : values,
      { when: gate },
    );
  });
}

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
function reserveCredits(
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

/** What a new statement's credit lines spend: each credit's balance read (spent plus left) down to what is left. */
function creditsSpent(result: StatementResult): CreditChange[] {
  const used = new Map<string, number>();
  for (const l of result.lines)
    if (l.kind === 'credit' && l.creditId)
      used.set(l.creditId, (used.get(l.creditId) ?? 0) - l.amountMinor);
  const left = new Map(result.evidence.creditsLeft.map((c) => [c.id, c.amountMinor]));
  return [...used].map(([id, spent]) => {
    const rest = left.get(id) ?? 0;
    return { id, from: spent + rest, to: rest };
  });
}

/**
 * Adds a new statement (revision 0) and its lines to `g`. The lines are gated on the statement row, so an insert
 * that wrote nothing leaves no orphan. `when` gates the statement itself (a close gates it on its period).
 */
export function insertStatement(
  g: Grant,
  s: NewStatement,
  newId: () => string,
  when: GrantCond[] = [],
): void {
  const named = s.orgId ? ['org_id'] : [];
  g.insertSelect(
    'billing_statements',
    [
      ...named,
      'id',
      'kind',
      'period_key',
      'reissue',
      'replaces_id',
      'status',
      'revision',
      'period_start_ms',
      'period_end_ms',
      'time_zone',
      'zone_fallback',
      'catalog_version',
      'currency',
      'subtotal_minor',
      'credits_minor',
      'total_minor',
      'rating_input_hash',
      'rater_version',
      'evidence_json',
      'rated_at',
      'created_at',
    ],
    [
      ...(s.orgId ? [s.orgId] : []),
      s.id,
      s.kind,
      s.periodKey,
      s.reissue,
      s.replacesId,
      'rated',
      0,
      s.periodStartMs,
      s.periodEndMs,
      s.timeZone,
      s.zoneFallback ? 1 : 0,
      s.catalogVersion,
      'usd',
      s.result.subtotalMinor,
      s.result.creditsMinor,
      s.result.total,
      s.ratingInputHash,
      s.raterVersion,
      JSON.stringify(s.result.evidence),
      s.now,
      s.now,
    ],
    { when },
  );
  const gate = [...when, exists('billing_statements', { id: s.id, revision: 0 })];
  addLines(g, s.id, 0, s.result.lines, s.covers, newId, gate, s.orgId);
  reserveCredits(g, creditsSpent(s.result), s.now, gate, s.orgId);
}

export interface Rerate {
  orgId: string;
  id: string;
  /** The revision the re-rate was computed against. */
  revision: number;
  catalogVersion: number;
  result: StatementResult;
  ratingInputHash: string;
  raterVersion: number;
  covers: StatementCovers;
  now: number;
  /** The credits the re-rate takes or gives back (M1), each from what the rater read. */
  credits?: readonly CreditChange[];
  /** Name `org_id` in the writes: only on a platform grant, which supplies none of its own. */
  named?: boolean;
}

/**
 * Adds the re-rate of a `rated` statement to `g`: its figures and lines are replaced. The update is a compare-and-set
 * on the status and revision it was computed against and must match one row, or the whole batch aborts and writes
 * nothing; `g` must carry `codes: { lineage: 'STATEMENT_CONFLICT' }` for that to read as a conflict. The new lines
 * are inserted and the old ones deleted only while the statement carries the new revision. The caller commits `g`
 * (alone, or in its own batch) and gets the new revision back.
 */
export function rerateStatement(g: Grant, r: Rerate, newId: () => string): number {
  const next = r.revision + 1;
  g.update('billing_statements', {
    set: {
      catalog_version: r.catalogVersion,
      subtotal_minor: r.result.subtotalMinor,
      credits_minor: r.result.creditsMinor,
      total_minor: r.result.total,
      rating_input_hash: r.ratingInputHash,
      rater_version: r.raterVersion,
      evidence_json: JSON.stringify(r.result.evidence),
      rated_at: r.now,
    },
    inc: ['revision'],
    where: {
      id: r.id,
      status: 'rated',
      revision: r.revision,
      ...(r.named ? { org_id: r.orgId } : {}),
    },
    require: 'one',
  });
  const gate = [exists('billing_statements', { id: r.id, revision: next })];
  addLines(g, r.id, next, r.result.lines, r.covers, newId, gate, r.named ? r.orgId : undefined);
  reserveCredits(g, r.credits ?? [], r.now, gate, r.named ? r.orgId : undefined);
  g.delete('billing_statement_lines', {
    where: { statement_id: r.id, statement_revision: r.revision },
    when: gate,
  });
  return next;
}

/** The job path's re-rate (the period close): its own `org.job.billing_period` grant, committed here. */
export async function rerateStatementJob(
  ctx: ServiceContext,
  r: Rerate,
  newId: () => string,
): Promise<number> {
  const g = jobGrant(ctx, {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId: r.orgId,
    tables: ['billing_statements', 'billing_statement_lines', 'billing_credits'],
    inactiveOk: true,
    codes: { lineage: 'STATEMENT_CONFLICT' },
  });
  const next = rerateStatement(g, r, newId);
  await g.commit();
  return next;
}
