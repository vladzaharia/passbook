import { ratingInputHash } from '../../../shared/billing/canonical.ts';
import { rateCore } from '../../../shared/billing/rate/rate-month.ts';
import {
  RATER_VERSION,
  rateStatement,
  type StatementAdjustment,
  type StatementResult,
} from '../../../shared/billing/rate/rate-statement.ts';
import type { RateLine } from '../../../shared/billing/rate/types.ts';
import { jobGrant } from '../../platform/authority.ts';
import { BILLING_PERIOD_JOB_PURPOSE } from '../../platform/authority-restricted/billing-statements.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { periodRow } from './repo-periods.ts';
import {
  adjustmentsOf,
  hasAdjustment,
  linesAtRevision,
  type StoredLine,
} from './repo-statement-input.ts';
import type { StatementCovers } from './repo-statement-write.ts';
import { rerateStatement } from './repo-statement-write.ts';
import { statementRow } from './repo-statements.ts';
import {
  type InputOptions,
  type InputPeriod,
  loadStatementInputs,
  type StatementInputs,
} from './statement-input.ts';

export interface Rating {
  inputs: StatementInputs;
  result: StatementResult;
  hash: string;
  covers: StatementCovers;
}

/** Rates a period from its rows alone, with the adjustments the caller found. The same rows give the same hash. */
export async function rateInputs(
  ctx: ServiceContext,
  orgId: string,
  p: InputPeriod,
  opts: InputOptions & { adjustments?: readonly StatementAdjustment[] } = {},
): Promise<Rating> {
  const inputs = await loadStatementInputs(ctx.env.DB, orgId, p, opts);
  const adjustments = opts.adjustments ?? [];
  const result = rateStatement(inputs.closing, inputs.opening, adjustments);
  const hash = await ratingInputHash({
    closing: inputs.closing,
    opening: inputs.opening,
    adjustments,
    overlayRevision: inputs.overlayRevision,
  });
  return {
    inputs,
    result,
    hash,
    covers: { arrears: [p.start_ms, p.end_ms], advance: [p.end_ms, inputs.nextEndMs] },
  };
}

const keyOf = (l: Pick<StoredLine, 'kind' | 'plan_id' | 'addon_id' | 'meter'>): string =>
  `${l.kind}|${l.plan_id ?? ''}|${l.addon_id ?? ''}|${l.meter ?? ''}`;

const STORED_ONLY = new Set(['credit', 'credit_carry', 'adjustment']);

/**
 * Late usage of period M (S1 section 3): M's arrears re-rated on today's rows, less the lines its statement
 * carries. Each nonzero difference is one adjustment for the next statement. `rated` statements are re-rated in place
 * instead, and a statement that already has an adjustment is left alone, so a retry adds nothing.
 */
export async function lateAdjustments(
  ctx: ServiceContext,
  orgId: string,
  prev: InputPeriod & { statement_id: string | null },
): Promise<StatementAdjustment[]> {
  if (!prev.statement_id) return [];
  const row = await statementRow(ctx.env.DB, orgId, prev.statement_id);
  if (row?.kind !== 'period' || row.status === 'void') return [];
  if (row.status === 'rated') {
    await rerate(ctx, { orgId, statementId: row.id, revision: row.revision }).catch((error) => {
      if (!(error instanceof ConflictError)) throw error;
    });
    return [];
  }
  if (await hasAdjustment(ctx.env.DB, orgId, row.id)) return [];
  const inputs = await loadStatementInputs(ctx.env.DB, orgId, prev, { credits: false });
  const now = new Map<string, { l: RateLine; sum: number }>();
  for (const l of rateCore(inputs.closing).lines.filter((x) => x.timing === 'arrears')) {
    const k = keyOf({
      kind: l.kind,
      plan_id: l.plan ?? null,
      addon_id: l.addonId ?? null,
      meter: l.meter ?? null,
    });
    now.set(k, { l, sum: (now.get(k)?.sum ?? 0) + l.amountMinor });
  }
  const stored = new Map<string, number>();
  for (const l of await linesAtRevision(ctx.env.DB, row.id)) {
    if (l.timing !== 'arrears' || STORED_ONLY.has(l.kind)) continue;
    stored.set(keyOf(l), (stored.get(keyOf(l)) ?? 0) + l.amount_minor);
  }
  const out: StatementAdjustment[] = [];
  for (const k of [...new Set([...now.keys(), ...stored.keys()])].sort()) {
    const delta = (now.get(k)?.sum ?? 0) - (stored.get(k) ?? 0);
    if (delta === 0) continue;
    const l = now.get(k)?.l;
    out.push({
      amountMinor: delta,
      ...(l?.plan ? { plan: l.plan } : {}),
      ...(l?.addonId ? { addonId: l.addonId } : {}),
      ...(l?.meter ? { meter: l.meter } : {}),
      sourceId: row.id,
      sourceRevision: row.revision,
    });
  }
  return out;
}

/**
 * Re-rates a `rated` period statement on today's rows. The same hash writes nothing; a different one replaces the
 * lines and bumps the revision. Returns the revision it ends on. S2b's approve calls this first.
 */
export async function rerate(
  ctx: ServiceContext,
  r: { orgId: string; statementId: string; revision: number },
): Promise<{ revision: number; changed: boolean }> {
  const row = await statementRow(ctx.env.DB, r.orgId, r.statementId);
  if (!row) throw new NotFoundError('Statement not found.', 'STATEMENT_NOT_FOUND');
  if (row.status !== 'rated' || row.revision !== r.revision || row.kind !== 'period')
    throw new ConflictError('The statement changed. Reload it.', 'STATEMENT_CONFLICT');
  const period = await periodRow(ctx.env.DB, r.orgId, row.period_start_ms);
  if (!period) throw new NotFoundError('Statement period not found.', 'STATEMENT_NOT_FOUND');
  const rating = await rateInputs(ctx, r.orgId, period, {
    adjustments: await adjustmentsOf(ctx.env.DB, r.orgId, row.id, row.revision),
  });
  if (rating.hash === row.rating_input_hash && row.rater_version === RATER_VERSION)
    return { revision: row.revision, changed: false };
  const g = jobGrant(ctx, {
    purpose: BILLING_PERIOD_JOB_PURPOSE,
    job: 'billing-period',
    orgId: r.orgId,
    tables: ['billing_statements', 'billing_statement_lines'],
    inactiveOk: true,
    codes: { lineage: 'STATEMENT_CONFLICT' },
  });
  const revision = rerateStatement(
    g,
    {
      orgId: r.orgId,
      id: row.id,
      revision: row.revision,
      catalogVersion: rating.inputs.catalogVersion,
      result: rating.result,
      ratingInputHash: rating.hash,
      raterVersion: RATER_VERSION,
      covers: rating.covers,
      now: ctx.clock.now(),
    },
    () => ctx.ids.id(),
  );
  await g.commit();
  return { revision, changed: true };
}
