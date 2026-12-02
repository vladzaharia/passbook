import { planOf } from '../../../shared/catalog/offers.ts';
import type { PlanId } from '../../../shared/catalog/types.ts';
import { formatDayIn } from '../../../shared/format-date.ts';
import { downgradeNoticeEmail } from '../../email/downgrade-notice.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';
import { loadChangeContext } from './plan-change-input.ts';
import { orgName } from './repo-overage.ts';
import { scheduledSubscription } from './repo-plan-change.ts';
import { managedObjects } from './repo-plan-change-managed.ts';

const LISTED = 25;

/** The mail for a scheduled downgrade that leaves managed IDs or brands over the new limit; null when it leaves none. */
export async function downgradeNotice(ctx: ServiceContext, orgId: string) {
  const sched = await scheduledSubscription(ctx.env.DB, orgId);
  if (!sched) return null;
  const c = await loadChangeContext(ctx, orgId);
  const target = planOf(c.catalog, sched.plan_id as PlanId);
  const included = Number(c.planValues[sched.plan_id]?.['identity.managed'] ?? 0);
  const objects = await managedObjects(ctx.env.DB, orgId, LISTED);
  const ids = objects.filter((o) => o.kind !== 'brand');
  const brands = objects.filter((o) => o.kind === 'brand');
  // The first `included` IDs stay; the brands beyond `included - 1` go.
  const goingIds = ids.slice(included).map((o) => `${o.brand}: ${o.ref}`);
  const goingBrands = brands
    .slice(0, Math.max(0, brands.length - Math.max(0, included - 1)))
    .map((o) => o.brand);
  if (!goingIds.length && !goingBrands.length) return null;
  const org = await orgName(ctx.env.DB, orgId);
  const base = baseUrl(ctx.env);
  return downgradeNoticeEmail({
    base,
    org: org?.name ?? '',
    planId: sched.plan_id,
    planLabel: target?.name ?? sched.plan_id,
    date: formatDayIn(sched.starts_at, c.zone),
    included,
    ids: goingIds,
    brands: goingBrands,
    link: `${base}/admin/plan`,
  });
}

/** Mails the org's admins the notice; run seven local days before the downgrade starts. */
export async function sendDowngradeNotice(ctx: ServiceContext, orgId: string): Promise<boolean> {
  const mail = await downgradeNotice(ctx, orgId);
  if (!mail) return false;
  const mailer = createEmailBindingMailer(ctx.env);
  for (const to of await readOrgAdminEmails(ctx.env.DB, orgId)) {
    try {
      await mailer.send({ to, ...mail });
    } catch {
      ctx.log.error('billing.downgrade_notice_failed', { orgId, code: 'BILLING_NOTICE_FAILED' });
    }
  }
  return true;
}
