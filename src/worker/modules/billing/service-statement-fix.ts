import {
  RATER_VERSION,
  type StatementLine,
  type StatementResult,
} from '../../../shared/billing/rate/rate-statement.ts';
import type { RateEvidence } from '../../../shared/billing/rate/types.ts';
import { checkAction } from '../../../shared/billing/statement-machine.ts';
import type { PlatformStatementDetailDto } from '../../../shared/contracts/billing-statement-actions.ts';
import type { StatementLineDto } from '../../../shared/contracts/billing-statements.ts';
import type { Actor } from '../../platform/actor.ts';
import { ConflictError, NotFoundError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { accountProvider } from './repo-accounts.ts';
import { periodRow } from './repo-periods.ts';
import { commitReissue, commitVoid, type VoidStep } from './repo-statement-fix.ts';
import {
  heldCreditState,
  isReplaced,
  lastLineRevision,
  nextReissue,
} from './repo-statement-fix-reads.ts';
import { adjustmentsOf, creditsHeldBy, creditsRemaining } from './repo-statement-input.ts';
import type { StatementCovers } from './repo-statement-lines.ts';
import type { NewStatement } from './repo-statement-write.ts';
import { type StatementRow, statementLines } from './repo-statements.ts';
import { statementDetail } from './service-statement-reads.ts';
import { seenStatement } from './service-statement-review.ts';
import { rateInputs } from './service-statements.ts';
import { refitCredits } from './statement-copy-credits.ts';

const REFUSALS = {
  STATEMENT_PAID: 'A paid statement cannot be changed. Refund it instead.',
  STATEMENT_REISSUED: 'The statement was reissued already.',
  STATEMENT_NOT_ACTIONABLE: 'The statement cannot take this action now.',
} as const;

/** The machine's verdict, with the real `replaced` fact; a refusal throws its code. */
async function allowed(
  ctx: ServiceContext,
  row: StatementRow,
  action: 'void' | 'reissue',
): Promise<void> {
  const check = checkAction(action, {
    status: row.status,
    kind: row.kind,
    totalMinor: row.total_minor,
    remoteState: false,
    invoiceRank: null,
    replaced: action === 'reissue' && (await isReplaced(ctx.env.DB, row.org_id, row.id)),
  });
  if (!check.ok) {
    const message =
      check.code in REFUSALS
        ? REFUSALS[check.code as keyof typeof REFUSALS]
        : REFUSALS.STATEMENT_NOT_ACTIONABLE;
    throw new ConflictError(message, check.code);
  }
}

/** The void steps for a statement that is not void: its held credits read as they stand now. */
async function voidStep(
  ctx: ServiceContext,
  row: StatementRow,
  held: ReadonlyMap<string, number>,
  extra: { reason?: string | undefined; note?: string | undefined },
): Promise<VoidStep> {
  const from = row.status as VoidStep['from'];
  const remote = from === 'issued' || from === 'uncollectible';
  const account = remote ? await accountProvider(ctx.env.DB, row.org_id) : null;
  return {
    orgId: row.org_id,
    id: row.id,
    from,
    revision: row.revision,
    totalMinor: row.total_minor,
    now: ctx.clock.now(),
    ...(await heldCreditState(ctx.env.DB, row.org_id, held)),
    ...extra,
    ...(account ? { provider: account.provider } : {}),
  };
}

const sendOutbox = (ctx: ServiceContext, orgId: string, step: VoidStep | null): void => {
  if (step?.provider) ctx.waitUntil(ctx.env.JOBS.send({ kind: 'billing.outbox', orgId }));
};

/** Voids a statement that is not paid: its credits come back, and an invoice at the provider is voided. */
export async function voidStatement(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: { revision: number; reason: string; note?: string | undefined },
): Promise<PlatformStatementDetailDto> {
  const row = await seenStatement(ctx, orgId, sid, input.revision);
  await allowed(ctx, row, 'void');
  const held = await creditsHeldBy(ctx.env.DB, orgId, sid);
  const step = await voidStep(ctx, row, held, { reason: input.reason, note: input.note });
  await commitVoid(ctx, admin, step, {
    actorType: admin.actorType,
    actorId: admin.actorId,
    orgId,
    action: 'billing.statement_void',
    targetType: 'billing_statement',
    targetId: sid,
    detail: {
      kind: row.kind,
      fromStatus: row.status,
      toStatus: 'void',
      fromRevision: row.revision,
      toRevision: row.revision + 1,
      totalMinor: row.total_minor,
      reason: input.reason,
    },
  });
  ctx.log.info('billing.statement_void', { orgId, code: 'void' });
  sendOutbox(ctx, orgId, step);
  return statementDetail(ctx, orgId, sid);
}

const lineOf = (l: StatementLineDto): StatementLine => {
  if (l.kind === 'adjustment')
    return {
      kind: 'adjustment',
      timing: 'arrears',
      amountMinor: l.amountMinor,
      sourceId: l.source?.id ?? '',
      sourceRevision: l.source?.revision ?? 0,
      ...(l.planId ? { plan: l.planId } : {}),
      ...(l.addonId ? { addonId: l.addonId } : {}),
      ...(l.meter ? { meter: l.meter } : {}),
    } as StatementLine;
  return {
    kind: l.kind,
    timing: l.timing,
    amountMinor: l.amountMinor,
    ...(l.planId ? { plan: l.planId } : {}),
    ...(l.toPlanId ? { to: l.toPlanId } : {}),
    ...(l.addonId ? { addonId: l.addonId } : {}),
    ...(l.meter ? { meter: l.meter } : {}),
    ...(l.quantity !== null ? { quantity: l.quantity } : {}),
    ...(l.sizeId ? { size: l.sizeId } : {}),
    ...(l.source?.kind === 'credit' ? { creditId: l.source.id } : {}),
  } as StatementLine;
};

/** A final or one-off statement again, as it was written: a closed subscription cannot be read again. */
async function copyOf(
  ctx: ServiceContext,
  row: StatementRow,
  held: ReadonlyMap<string, number>,
  base: Pick<NewStatement, 'id' | 'reissue' | 'now'>,
): Promise<NewStatement> {
  const stored = await statementLines(
    ctx.env.DB,
    row.org_id,
    row.id,
    await lastLineRevision(ctx.env.DB, row.org_id, row.id),
  );
  const span = (timing: 'advance' | 'arrears'): readonly [number, number] => {
    const l = stored.find((x) => x.timing === timing);
    return l ? [l.coversStartMs, l.coversEndMs] : [row.period_start_ms, row.period_end_ms];
  };
  const covers: StatementCovers = { arrears: span('arrears'), advance: span('advance') };
  const asWritten: StatementResult = {
    lines: stored.map(lineOf),
    subtotalMinor: row.subtotal_minor,
    creditsMinor: row.credits_minor,
    total: row.total_minor,
    evidence: JSON.parse(row.evidence_json) as RateEvidence,
  };
  // The credits as they are now, not as they were rated: one may be revoked or spent elsewhere since.
  const ids = [
    ...new Set(stored.flatMap((l) => (l.source?.kind === 'credit' ? [l.source.id] : []))),
  ];
  const now = await creditsRemaining(ctx.env.DB, row.org_id, ids);
  const result = refitCredits(
    asWritten,
    new Map(ids.map((id) => [id, (now.get(id) ?? 0) + (now.has(id) ? (held.get(id) ?? 0) : 0)])),
  );
  return {
    ...base,
    kind: row.kind,
    periodKey: row.period_key,
    replacesId: row.id,
    periodStartMs: row.period_start_ms,
    periodEndMs: row.period_end_ms,
    timeZone: row.time_zone,
    zoneFallback: row.zone_fallback === 1,
    catalogVersion: row.catalog_version,
    result,
    ratingInputHash: row.rating_input_hash,
    raterVersion: row.rater_version,
    covers,
  };
}

/** A period statement re-rated on today's rows, with the source's adjustments and the credits it holds. */
async function ratedAgain(
  ctx: ServiceContext,
  row: StatementRow,
  held: ReadonlyMap<string, number>,
  base: Pick<NewStatement, 'id' | 'reissue' | 'now'>,
): Promise<NewStatement> {
  const period = await periodRow(ctx.env.DB, row.org_id, row.period_start_ms);
  if (!period) throw new NotFoundError('Statement period not found.', 'STATEMENT_NOT_FOUND');
  const rating = await rateInputs(ctx, row.org_id, period, {
    adjustments: await adjustmentsOf(
      ctx.env.DB,
      row.org_id,
      row.id,
      await lastLineRevision(ctx.env.DB, row.org_id, row.id),
    ),
    held,
  });
  return {
    ...base,
    kind: 'period',
    periodKey: row.period_key,
    replacesId: row.id,
    periodStartMs: row.period_start_ms,
    periodEndMs: row.period_end_ms,
    timeZone: row.time_zone,
    zoneFallback: row.zone_fallback === 1,
    catalogVersion: rating.inputs.catalogVersion,
    result: rating.result,
    ratingInputHash: rating.hash,
    raterVersion: RATER_VERSION,
    covers: rating.covers,
  };
}

/**
 * Replaces a statement in one batch: it is voided first (unless it is void already), then the new one is rated and
 * takes the credits back. The new statement is `rated`; approve and issue it as any other. Returns the new one.
 */
export async function reissueStatement(
  ctx: ServiceContext,
  admin: Actor,
  orgId: string,
  sid: string,
  input: { revision: number; note?: string | undefined },
): Promise<PlatformStatementDetailDto> {
  const row = await seenStatement(ctx, orgId, sid, input.revision);
  await allowed(ctx, row, 'reissue');
  const held = await creditsHeldBy(ctx.env.DB, orgId, sid);
  const step = row.status === 'void' ? null : await voidStep(ctx, row, held, {});
  const now = step?.now ?? ctx.clock.now();
  const base = {
    id: ctx.ids.id(),
    reissue: await nextReissue(ctx.env.DB, orgId, row.kind, row.period_key),
    now,
  };
  const replacement =
    row.kind === 'period'
      ? await ratedAgain(ctx, row, held, base)
      : await copyOf(ctx, row, held, base);
  await commitReissue(
    ctx,
    admin,
    {
      void: step,
      orgId,
      id: sid,
      status: 'void',
      revision: row.revision,
      totalMinor: row.total_minor,
      note: input.note,
      now,
      replacement,
    },
    {
      actorType: admin.actorType,
      actorId: admin.actorId,
      orgId,
      action: 'billing.statement_reissue',
      targetType: 'billing_statement',
      targetId: sid,
      detail: {
        kind: row.kind,
        fromStatus: row.status,
        toStatus: 'void',
        fromRevision: row.revision,
        toRevision: row.status === 'void' ? row.revision : row.revision + 1,
        totalMinor: row.total_minor,
      },
    },
  );
  ctx.log.info('billing.statement_reissue', { orgId, code: 'void' });
  sendOutbox(ctx, orgId, step);
  return statementDetail(ctx, orgId, base.id);
}
