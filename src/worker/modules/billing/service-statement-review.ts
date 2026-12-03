import { RATER_VERSION } from '../../../shared/billing/rate/rate-statement.ts';
import { checkAction } from '../../../shared/billing/statement-machine.ts';
import type { PlatformStatementDetailDto } from '../../../shared/contracts/billing-statement-actions.ts';
import type { Actor } from '../../platform/actor.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { periodRow } from './repo-periods.ts';
import { commitApprove, commitRerate } from './repo-statement-actions.ts';
import { adjustmentsOf, creditsHeldBy } from './repo-statement-input.ts';
import { type StatementRow, statementRow } from './repo-statements.ts';
import { statementDetail } from './service-statement-reads.ts';
import { creditChanges, type Rating, rateInputs } from './service-statements.ts';

const usd = (minor: number): string => `$${(minor / 100).toFixed(2)}`;

/** The row the admin means, still at the revision they saw. */
export async function seenStatement(
  ctx: ServiceContext,
  orgId: string,
  sid: string,
  seen: number,
): Promise<StatementRow> {
  const row = await statementRow(ctx.env.DB, orgId, sid);
  if (!row) throw new NotFoundError('Statement not found.', 'STATEMENT_NOT_FOUND');
  if (row.revision !== seen)
    throw new ConflictError('The statement changed. Reload it.', 'STATEMENT_CONFLICT');
  return row;
}

/** The machine's verdict for an admin step on a statement; a refusal throws its code. */
export function allow(row: StatementRow, action: 'approve' | 'rerate' | 'issue'): void {
  const check = checkAction(action, {
    status: row.status,
    kind: row.kind,
    totalMinor: row.total_minor,
    remoteState: false,
    invoiceRank: null,
    replaced: false,
  });
  if (!check.ok) throw new ConflictError('The statement cannot take this action now.', check.code);
}

interface Rerated {
  rating: Rating;
  held: ReadonlyMap<string, number>;
  same: boolean;
}

/** The period statement re-rated on today's rows, with what it already holds of each credit. */
async function reratedOn(ctx: ServiceContext, row: StatementRow): Promise<Rerated> {
  const period = await periodRow(ctx.env.DB, row.org_id, row.period_start_ms);
  if (!period) throw new NotFoundError('Statement period not found.', 'STATEMENT_NOT_FOUND');
  const held = await creditsHeldBy(ctx.env.DB, row.org_id, row.id);
  const rating = await rateInputs(ctx, row.org_id, period, {
    adjustments: await adjustmentsOf(ctx.env.DB, row.org_id, row.id, row.revision),
    held,
  });
  const same = rating.hash === row.rating_input_hash && row.rater_version === RATER_VERSION;
  return { rating, held, same };
}

async function commitRerated(
  ctx: ServiceContext,
  admin: Actor,
  row: StatementRow,
  r: Rerated,
  trigger: 'approve' | 'rerate',
): Promise<void> {
  await commitRerate(
    ctx,
    admin,
    {
      orgId: row.org_id,
      id: row.id,
      revision: row.revision,
      catalogVersion: r.rating.inputs.catalogVersion,
      result: r.rating.result,
      ratingInputHash: r.rating.hash,
      raterVersion: RATER_VERSION,
      covers: r.rating.covers,
      now: ctx.clock.now(),
      credits: creditChanges(r.held, r.rating),
    },
    {
      actorType: admin.actorType,
      actorId: admin.actorId,
      orgId: row.org_id,
      action: 'billing.statement_rerate',
      targetType: 'billing_statement',
      targetId: row.id,
      detail: {
        kind: row.kind,
        fromStatus: 'rated',
        toStatus: 'rated',
        fromRevision: row.revision,
        toRevision: row.revision + 1,
        totalMinor: r.rating.result.total,
        reason: trigger,
      },
    },
  );
  ctx.log.info('billing.statement_rerate', { orgId: row.org_id, code: 'rated' });
}

/**
 * Approves a `rated` statement the admin has seen. A period statement is re-rated first: if today's rows give other
 * figures, those are saved and the admin is told to look again (nothing is approved on figures they did not see).
 */
export async function approveStatement(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: { revision: number; note?: string | undefined },
): Promise<PlatformStatementDetailDto> {
  const row = await seenStatement(ctx, orgId, sid, input.revision);
  allow(row, 'approve');
  if (row.kind === 'period') {
    const r = await reratedOn(ctx, row);
    if (!r.same) {
      await commitRerated(ctx, admin, row, r, 'approve');
      throw new ConflictError(
        `Figures changed since you looked: the total is now ${usd(r.rating.result.total)}. Review and approve again.`,
        'STATEMENT_RERATED',
      );
    }
  }
  const now = ctx.clock.now();
  await commitApprove(
    ctx,
    admin,
    {
      orgId,
      id: sid,
      action: 'approve',
      from: 'rated',
      to: 'approved',
      revision: row.revision,
      totalMinor: row.total_minor,
      now,
      set: { approved_at: now, ...(input.note ? { note: input.note } : {}) },
      note: input.note,
    },
    {
      actorType: admin.actorType,
      actorId: admin.actorId,
      orgId,
      action: 'billing.statement_approve',
      targetType: 'billing_statement',
      targetId: sid,
      detail: {
        kind: row.kind,
        fromStatus: 'rated',
        toStatus: 'approved',
        fromRevision: row.revision,
        toRevision: row.revision + 1,
        totalMinor: row.total_minor,
      },
    },
  );
  ctx.log.info('billing.statement_approve', { orgId, code: 'approved' });
  return statementDetail(ctx, orgId, sid);
}

/** Re-rates a `rated` period statement on today's rows; the same figures change nothing. */
export async function rerateStatementNow(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: { revision: number },
): Promise<PlatformStatementDetailDto & { changed: boolean }> {
  const row = await seenStatement(ctx, orgId, sid, input.revision);
  allow(row, 'rerate');
  const r = await reratedOn(ctx, row);
  if (!r.same) await commitRerated(ctx, admin, row, r, 'rerate');
  return { ...(await statementDetail(ctx, orgId, sid)), changed: !r.same };
}
