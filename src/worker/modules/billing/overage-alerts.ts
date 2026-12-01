import { billingAlertEmail } from '../../email/billing-alert.ts';
import { baseUrl } from '../../platform/env.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { createEmailBindingMailer } from '../delivery/mailer.ts';
import { isPreviewOnlyOrg } from '../developer/fence.ts';
import { readOrgAdminEmails } from '../retention/repo.ts';
import { percentOf } from './overage-percent.ts';
import { claimAlert, type OverageRow, orgName } from './repo-overage.ts';

export const THRESHOLDS = [50, 80, 100] as const;

/**
 * C14 seam: a predicate that holds an alert back (the org is about to move up, so a cap warning would mislead).
 * A suppressed alert is still claimed for the period, so it is not sent late.
 */
export type AlertSuppressor = (
  ctx: ServiceContext,
  input: { orgId: string; threshold: number; periodStart: number },
) => Promise<boolean>;
export const ALERT_SUPPRESSORS: AlertSuppressor[] = [];

/**
 * Claims each threshold the month has crossed, once per period, and mails the org admins the highest one newly
 * claimed (a jump from 40% to 100% sends one mail, not three).
 */
export async function sendOverageAlerts(
  ctx: ServiceContext,
  row: OverageRow,
  planId: string,
): Promise<void> {
  const cap = row.effective_cap_minor;
  if (cap === null) return;
  const percent = percentOf(row.extras_minor, cap);
  let fresh = 0;
  for (const t of THRESHOLDS)
    if (
      percent >= t &&
      (await claimAlert(ctx.env.DB, row.org_id, row.period_start, t, ctx.clock.now()))
    )
      fresh = t;
  if (fresh === 0 || row.alerts !== 1) return;
  for (const suppress of ALERT_SUPPRESSORS)
    if (await suppress(ctx, { orgId: row.org_id, threshold: fresh, periodStart: row.period_start }))
      return;
  if (await isPreviewOnlyOrg(ctx.env.DB, row.org_id)) return;
  const org = await orgName(ctx.env.DB, row.org_id);
  if (!org) return;
  const base = baseUrl(ctx.env);
  const mail = billingAlertEmail({
    base,
    org: org.name,
    planId,
    percent: fresh,
    extrasMinor: row.extras_minor,
    capMinor: cap,
    link: `${base}/admin/plan`,
  });
  const mailer = createEmailBindingMailer(ctx.env);
  for (const to of await readOrgAdminEmails(ctx.env.DB, row.org_id)) {
    try {
      await mailer.send({ to, ...mail });
    } catch {
      // Provider errors can carry message content, so none is logged.
      ctx.log.error('billing.overage_alert_failed', {
        orgId: row.org_id,
        code: 'BILLING_ALERT_FAILED',
      });
    }
  }
}
