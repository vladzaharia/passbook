import type {
  PlanChangeInput,
  PlanChangePreviewDto,
  PlanChangeResultDto,
  UndoResultDto,
} from '../../../shared/contracts/billing-plan-change.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { guardPlanChange, isStubSlotAbort, stubSlotTaken } from './linkage-guard.ts';
import {
  type ChangeContext,
  dayOf,
  loadChangeContext,
  midnightAfter,
} from './plan-change-input.ts';
import { planFor } from './plan-change-plan.ts';
import {
  purchasesEndedAt,
  scheduledPurchases,
  scheduledSubscription,
  subscriptionById,
} from './repo-plan-change.ts';
import { type BillingBy, writeChange, writeDrop, writeUndo } from './repo-plan-change-write.ts';

const changed = () => new ConflictError('The plan changed. Reload and retry.', 'BILLING_CHANGED');

export async function previewPlanChange(
  ctx: ServiceContext,
  orgId: string,
  want: PlanChangeInput,
): Promise<PlanChangePreviewDto> {
  return (await planFor(ctx, await loadChangeContext(ctx, orgId), want)).preview;
}

const byOf = (by: BillingBy): string | null =>
  by.kind === 'platform'
    ? by.userId
    : by.authority.kind === 'session'
      ? by.authority.userId
      : by.authority.keyId;

/** Applies the change `previewPlanChange` shows: an upgrade or annual-to-monthly now, a downgrade at its date. */
export async function applyPlanChange(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  by: BillingBy,
  want: PlanChangeInput,
): Promise<PlanChangeResultDto> {
  const c = await loadChangeContext(ctx, orgId);
  const p = await planFor(ctx, c, want);
  await guardPlanChange(ctx, orgId, p.to);
  const [old, oldPurchases] = await Promise.all([
    scheduledSubscription(ctx.env.DB, orgId),
    scheduledPurchases(ctx.env.DB, orgId),
  ]);
  const id = ctx.ids.id();
  const ended = c.held.filter((h) => p.endAddonIds.includes(h.addon_id));
  try {
    await writeChange(
      ctx,
      {
        orgId,
        by,
        activeId: c.sub.id,
        accountRevision: c.account.revision,
        next: {
          id,
          catalogVersion: c.sub.catalog_version,
          plan: p.to,
          interval: p.interval,
          status: p.immediate ? 'active' : 'scheduled',
          kind: p.kind === 'switch' ? 'renewal' : p.kind,
          startsAt: p.at,
          holdUntil: p.holdUntil,
          termEndsAt: p.termEndsAt,
        },
        billable: p.immediate ? true : null,
        endPurchaseIds: ended.map((h) => h.id),
        keep: p.keep
          .filter((k) => k.ticked)
          .map((k) => ({
            id: ctx.ids.id(),
            addonId: k.addonId,
            quantity: k.quantity,
            key: `chg:${id}:${k.addonId}`,
          })),
        replace: old ? { subId: old.id, purchaseIds: oldPurchases.map((x) => x.id) } : null,
        createdBy: byOf(by),
        now: c.now,
        audit: {
          ...auditActor(actor),
          orgId,
          action: 'org.billing_plan_change',
          targetType: 'org',
          targetId: orgId,
          detail: {
            kind: p.kind,
            plan: { from: c.sub.plan_id, to: p.to },
            interval: { from: c.sub.interval, to: p.interval },
            effectiveOn: p.preview.effectiveOn,
            ended: p.endAddonIds,
            kept: p.keep.filter((k) => k.ticked).map((k) => k.addonId),
            keptQuantity: p.keep.filter((k) => k.ticked).map((k) => k.quantity),
            deltaMinor: p.preview.deltaMinor,
            annualCreditMinor: p.preview.annualCreditMinor,
          },
        },
      },
      c.sub.catalog_version,
    );
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'BILLING_CHANGED') throw changed();
    if (classifyD1Error(error)?.kind === 'unique') throw changed();
    if (isStubSlotAbort(error)) throw stubSlotTaken();
    throw error;
  }
  ctx.log.info('billing.plan_change', { orgId, kind: p.kind, plan: p.to });
  return {
    kind: p.kind,
    state: p.immediate ? 'applied' : 'scheduled',
    subscriptionId: id,
    effectiveAt: p.at,
    effectiveOn: p.preview.effectiveOn,
    preview: p.preview,
  };
}

/** The undo window of a chosen upgrade: the terms' days, counted in local days, and the same period. */
export function undoOpen(c: ChangeContext): boolean {
  const s = c.sub;
  if (s.change_kind !== 'upgrade' || !s.previous_id) return false;
  const days = c.catalog.terms.hold.undoDays;
  const until = midnightAfter(dayOf(s.starts_at, c.zone), days + 1, c.zone);
  return c.now < until && s.starts_at >= c.period.startMs;
}

/** Undo of a chosen upgrade: the earlier plan returns with the add-ons it ended, so the credit reverses. */
export async function undoPlanChange(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  by: BillingBy,
): Promise<UndoResultDto> {
  const c = await loadChangeContext(ctx, orgId);
  if (!undoOpen(c) || !c.sub.previous_id)
    throw new ConflictError('This change can no longer be undone.', 'UNDO_NOT_ALLOWED');
  const restore = await purchasesEndedAt(ctx.env.DB, orgId, c.sub.starts_at);
  const previousId = c.sub.previous_id;
  const previous = await subscriptionById(ctx.env.DB, orgId, previousId);
  if (previous) await guardPlanChange(ctx, orgId, previous.plan_id);
  try {
    await writeUndo(ctx, {
      orgId,
      by,
      currentId: c.sub.id,
      previousId,
      restoreIds: restore.map((r) => r.id),
      accountRevision: c.account.revision,
      billable: true,
      now: c.now,
      audit: {
        ...auditActor(actor),
        orgId,
        action: 'org.billing_plan_undo',
        targetType: 'org',
        targetId: orgId,
        detail: { from: c.sub.plan_id, restored: restore.map((r) => r.addon_id) },
      },
    });
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'BILLING_CHANGED') throw changed();
    if (isStubSlotAbort(error)) throw stubSlotTaken();
    throw error;
  }
  return { subscriptionId: previousId, restoredAddonIds: restore.map((r) => r.addon_id) };
}

/** Drops the scheduled downgrade and the add-ons kept with it. */
export async function dropScheduledChange(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  by: BillingBy,
): Promise<{ removed: boolean }> {
  const c = await loadChangeContext(ctx, orgId);
  const sched = await scheduledSubscription(ctx.env.DB, orgId);
  if (!sched) return { removed: false };
  const purchases = await scheduledPurchases(ctx.env.DB, orgId);
  try {
    await writeDrop(ctx, {
      orgId,
      by,
      subId: sched.id,
      purchaseIds: purchases.map((p) => p.id),
      accountRevision: c.account.revision,
      now: c.now,
      audit: {
        ...auditActor(actor),
        orgId,
        action: 'org.billing_scheduled_change_removed',
        targetType: 'org',
        targetId: orgId,
        detail: { plan: sched.plan_id, effectiveOn: dayOf(sched.starts_at, c.zone) },
      },
    });
  } catch (error) {
    if (error instanceof ConflictError && error.code === 'BILLING_CHANGED') throw changed();
    throw error;
  }
  return { removed: true };
}
