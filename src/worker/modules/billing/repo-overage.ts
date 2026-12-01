import { grant, jobGrant } from '../../platform/authority.ts';
import {
  BILLING_OVERAGE_CAP_PURPOSE,
  BILLING_OVERAGE_JOB_PURPOSE,
} from '../../platform/authority-restricted/billing-overage.ts';
import { all, first } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import type { TenantPassWrite } from '../passes/http.ts';
import { capabilityChecks, tenantPrincipal } from '../passes/repo-authority.ts';

export interface OverageRow {
  org_id: string;
  cap_minor: number | null;
  alerts: number;
  period_start: number;
  period_end: number;
  extras_minor: number;
  effective_cap_minor: number | null;
  paused: number;
  computed_at: number;
  updated_at: number;
}

export const overageRow = (db: D1Database, orgId: string) =>
  first<OverageRow>(
    db,
    `SELECT org_id, cap_minor, alerts, period_start, period_end, extras_minor, effective_cap_minor, paused,
       computed_at, updated_at FROM billing_overage WHERE org_id = ?`,
    [orgId],
  );

export const orgName = (db: D1Database, orgId: string) =>
  first<{ name: string }>(db, 'SELECT name FROM orgs WHERE id = ?', [orgId]);

/** Orgs with an active subscription whose figures are older than `before`, oldest first. */
export const dueForOverage = (db: D1Database, before: number, limit: number) =>
  all<{ org_id: string }>(
    db,
    `SELECT s.org_id FROM billing_subscriptions s
     JOIN orgs o ON o.id = s.org_id AND o.status = 'active'
     LEFT JOIN billing_overage b ON b.org_id = s.org_id
     WHERE s.status = 'active' AND COALESCE(b.computed_at, 0) <= ?
     ORDER BY COALESCE(b.computed_at, 0), s.org_id LIMIT ?`,
    [before, limit],
  );

export interface OverageFigures {
  periodStart: number;
  periodEnd: number;
  extrasMinor: number;
  effectiveCapMinor: number | null;
  paused: boolean;
}

const jobGrantOf = (ctx: ServiceContext, orgId: string, tables: readonly string[]) =>
  jobGrant(ctx, { purpose: BILLING_OVERAGE_JOB_PURPOSE, job: 'billing.overage', orgId, tables });

/** Stores a recompute's figures, keeping the org's custom cap and alert preference. */
export async function writeFigures(
  ctx: ServiceContext,
  orgId: string,
  f: OverageFigures,
  now: number,
): Promise<void> {
  const g = jobGrantOf(ctx, orgId, ['billing_overage']);
  g.upsert(
    'billing_overage',
    [
      'period_start',
      'period_end',
      'extras_minor',
      'effective_cap_minor',
      'paused',
      'computed_at',
      'updated_at',
    ],
    [f.periodStart, f.periodEnd, f.extrasMinor, f.effectiveCapMinor, f.paused ? 1 : 0, now, now],
    {
      update: [
        'period_start',
        'period_end',
        'extras_minor',
        'effective_cap_minor',
        'paused',
        'computed_at',
      ],
    },
  );
  await g.commit();
}

/** Starts the back-off of an org the recompute could not rate: it is tried again in an hour. */
export async function markOverage(ctx: ServiceContext, orgId: string, now: number): Promise<void> {
  const g = jobGrantOf(ctx, orgId, ['billing_overage']);
  g.upsert('billing_overage', ['computed_at', 'updated_at'], [now, now], {
    update: ['computed_at'],
  });
  await g.commit();
}

/**
 * The custom cap and alert preference, the figures rated on them and the audit row, in one batch. The row is left
 * due (`computed_at` 0) and its `paused` as it was: the next recompute raises or lifts the pause through the
 * projection, which only the job may write.
 */
export async function writeSettings(
  ctx: ServiceContext,
  authority: TenantPassWrite,
  s: { capMinor: number | null; alerts: boolean },
  figures: OverageFigures | null,
  now: number,
  audit: AuditEntry,
): Promise<void> {
  const g = grant(ctx, {
    purpose: BILLING_OVERAGE_CAP_PURPOSE,
    principal: tenantPrincipal(authority),
    checks: capabilityChecks(authority),
    target: authority.orgId,
    tables: ['billing_overage'],
  });
  const fig = figures
    ? {
        columns: [
          'period_start',
          'period_end',
          'extras_minor',
          'effective_cap_minor',
          'computed_at',
        ],
        values: [
          figures.periodStart,
          figures.periodEnd,
          figures.extrasMinor,
          figures.effectiveCapMinor,
          0,
        ],
      }
    : { columns: [], values: [] };
  g.upsert(
    'billing_overage',
    ['cap_minor', 'alerts', 'updated_at', ...fig.columns],
    [s.capMinor, s.alerts ? 1 : 0, now, ...fig.values],
    { update: ['cap_minor', 'alerts', 'updated_at', ...fig.columns] },
  );
  grantedAudit(g, ctx, audit);
  await g.commit();
}

/** Claims one alert of the period; true only for the call that inserted it. */
export async function claimAlert(
  ctx: ServiceContext,
  orgId: string,
  periodStart: number,
  threshold: number,
  now: number,
): Promise<boolean> {
  const g = jobGrantOf(ctx, orgId, ['billing_overage_alerts']);
  g.upsert(
    'billing_overage_alerts',
    ['period_start', 'threshold', 'sent_at'],
    [periodStart, threshold, now],
    { doNothing: true, returning: ['threshold'] },
  );
  const [claim] = await g.commit();
  return (claim?.results?.length ?? 0) === 1;
}

/** The highest alert sent this period; 0 when none. */
export async function reachedThreshold(
  db: D1Database,
  orgId: string,
  periodStart: number,
): Promise<number> {
  const row = await first<{ top: number | null }>(
    db,
    'SELECT MAX(threshold) AS top FROM billing_overage_alerts WHERE org_id = ? AND period_start = ?',
    [orgId, periodStart],
  );
  return row?.top ?? 0;
}
