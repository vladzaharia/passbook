import type { PlanId } from '../../../shared/catalog/types.ts';
import type {
  OrgBillingDto,
  SetBillingPlanInput,
} from '../../../shared/contracts/billing-accounts.ts';
import { resolveOrgTimeZone } from '../../../shared/time-zone.ts';
import type { PlatformCaller } from '../../platform/actor.ts';
import type { Actor } from '../../platform/context.ts';
import { classifyD1Error } from '../../platform/db.ts';
import { ConflictError, NotFoundError, ValidationError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditActor } from '../audit/service.ts';
import { byUserOfCaller } from '../idp/actor.ts';
import { orgIsDeveloper, orgIsPersonal } from '../orgs/repo-entitlements.ts';
import { getOrgSettings } from '../settings/service.ts';
import { localDate } from '../usage/periods.ts';
import { guardPlanChange, isStubSlotAbort, stubSlotTaken } from './linkage-guard.ts';
import { annualTermEnd } from './plan-set-term.ts';
import {
  accountRow,
  activeSubscription,
  catalogPlan,
  standingPurchases,
  writePlan,
} from './repo-accounts.ts';
import { latestPublishedVersion } from './repo-catalog.ts';
import { planStartOneOff } from './service-one-off.ts';

const notFound = () => new NotFoundError('Organization not found.', 'ORG_NOT_FOUND');
const changed = () => new ConflictError('The plan changed. Reload and retry.', 'BILLING_CHANGED');

/** `YYYY-MM-DD` of an instant in the org's zone, never UTC. */
function localDay(ms: number, zone: string): string {
  const { y, m, d } = localDate(ms, zone);
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** The org's billing summary: account, standing subscription and purchases, dates in the org's zone. */
export async function readOrgBilling(ctx: ServiceContext, orgId: string): Promise<OrgBillingDto> {
  const db = ctx.env.DB;
  const [account, sub, purchases, settings] = await Promise.all([
    accountRow(db, orgId),
    activeSubscription(db, orgId),
    standingPurchases(db, orgId),
    getOrgSettings(ctx, orgId),
  ]);
  if (!account) throw notFound();
  const zone = resolveOrgTimeZone(settings['org.timeZone']);
  const on = (ms: number | null) => (ms === null ? null : localDay(ms, zone));
  return {
    orgId,
    payerOrgId: account.payer_org_id === orgId ? orgId : null,
    billable: account.billable === 1,
    timeZone: zone,
    subscription: sub && {
      id: sub.id,
      planId: sub.plan_id,
      interval: sub.interval,
      status: sub.status,
      catalogVersion: sub.catalog_version,
      changeKind: sub.change_kind,
      startsAt: sub.starts_at,
      startsOn: localDay(sub.starts_at, zone),
      endsAt: sub.ends_at,
      endsOn: on(sub.ends_at),
    },
    purchases: purchases.map((p) => ({
      id: p.id,
      addonId: p.addon_id,
      quantity: p.quantity,
      status: p.status,
      renews: p.renews === 1,
      startsAt: p.starts_at,
      startsOn: localDay(p.starts_at, zone),
      endsAt: p.ends_at,
      endsOn: on(p.ends_at),
    })),
  };
}

/**
 * A platform admin moves an org to a plan of the newest published catalog. The new subscription starts now;
 * the entitlements follow in a later package, so this writes billing only.
 */
export async function setOrgPlan(
  ctx: ServiceContext,
  actor: Actor,
  orgId: string,
  input: SetBillingPlanInput,
  admin: PlatformCaller,
): Promise<OrgBillingDto> {
  const db = ctx.env.DB;
  const [account, sub, version] = await Promise.all([
    accountRow(db, orgId),
    activeSubscription(db, orgId),
    latestPublishedVersion(db),
  ]);
  if (!account || !sub) throw notFound();
  if (!version) throw new NotFoundError('No catalog is published yet.', 'CATALOG_NOT_FOUND');
  const plan = await catalogPlan(db, version.version, input.plan);
  if (!plan) throw new ValidationError('That plan is not in the catalog.', [], 'PLAN_NOT_FOUND');
  // A quoted plan (Enterprise) is set by accepting its quote, which writes the overlay the rater needs.
  if (plan.quoted === 1)
    throw new ValidationError(
      'That plan is set by accepting a quote. Send the organization a quote instead.',
      [{ path: 'plan', message: 'Quoted plans come through a quote.' }],
      'PLAN_QUOTED',
    );
  // The `developer` and `personal` presets belong to developer and personal orgs, and those take no other (triggers hold the same).
  const [developer, personal] = await Promise.all([
    orgIsDeveloper(db, orgId),
    orgIsPersonal(db, orgId),
  ]);
  if ((input.plan === 'developer') !== developer || (input.plan === 'personal') !== personal)
    throw new ValidationError(
      'That plan does not fit this organization type. Choose another plan.',
      [{ path: 'plan', message: 'Not available for this organization.' }],
      'PLAN_ORG_KIND_MISMATCH',
    );
  if (
    sub.plan_id === input.plan &&
    sub.interval === input.interval &&
    sub.catalog_version === version.version
  )
    return readOrgBilling(ctx, orgId);

  await guardPlanChange(ctx, orgId, input.plan);
  const now = ctx.clock.now();
  const by = await byUserOfCaller(db, admin);
  const next = {
    id: ctx.ids.id(),
    catalogVersion: version.version,
    plan: input.plan,
    interval: input.interval,
    termEndsAt: null as number | null,
  };
  // The advance of a period the org already pays for was billed at the last close or by an earlier one-off. A move
  // between billable plans, or onto a newer catalog, is prorated by the close from the subscription history (D3).
  const wasBillable =
    account.billable === 1 &&
    (await catalogPlan(db, sub.catalog_version, sub.plan_id))?.billable === 1;
  const oneOff =
    plan.billable === 1 && !wasBillable
      ? await planStartOneOff(ctx, {
          orgId,
          subscriptionId: next.id,
          replacesId: sub.id,
          plan: input.plan as PlanId,
          interval: input.interval,
          catalogVersion: version.version,
        })
      : null;
  if (input.interval === 'year') next.termEndsAt = await annualTermEnd(ctx, orgId, now);
  try {
    await writePlan(ctx, {
      orgId,
      admin,
      endId: sub.id,
      accountRevision: account.revision,
      next,
      oneOff,
      billable: plan.billable === 1,
      by,
      now,
      audit: {
        ...auditActor(actor),
        orgId,
        action: 'org.billing_plan_set',
        targetType: 'org',
        targetId: orgId,
        detail: {
          plan: { from: sub.plan_id, to: input.plan },
          interval: { from: sub.interval, to: input.interval },
          catalogVersion: version.version,
          ...(input.note ? { note: input.note } : {}),
        },
      },
    });
  } catch (error) {
    // A change that landed between the read and the write moved the subscription or the revision: the batch aborted whole.
    if (error instanceof ConflictError && error.code === 'BILLING_CHANGED') throw changed();
    if (classifyD1Error(error)?.kind === 'unique') throw changed();
    if (isStubSlotAbort(error)) throw stubSlotTaken();
    throw error;
  }
  ctx.log.info('billing.plan_set', { orgId, plan: input.plan });
  return readOrgBilling(ctx, orgId);
}
