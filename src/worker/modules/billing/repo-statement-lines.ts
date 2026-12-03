import type { StatementLine } from '../../../shared/billing/rate/rate-statement.ts';
import type { GrantCond } from '../../platform/authority-cond.ts';
import type { Grant } from '../../platform/authority-grant.ts';

/** The days a line covers: advance fees the next period, the rest the period of the statement. */
export interface StatementCovers {
  arrears: readonly [number, number];
  advance: readonly [number, number];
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
export function addLines(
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
