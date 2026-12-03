import { jobGrant } from '../../platform/authority.ts';
import { gte } from '../../platform/authority-expr.ts';
import { BILLING_PROJECTION_PURPOSE } from '../../platform/authority-restricted/billing-projection.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { grantedAudit } from '../audit/repo-granted.ts';
import type { AuditEntry } from '../audit/types.ts';
import { writePackGrants } from './repo-grant-write.ts';

export const BATCH = 25;

/** How long an org the projection could not resolve is left alone. */
export const BACKOFF_MS = 3_600_000;

export interface GrantRow {
  key: string;
  kind: 'add' | 'raise';
  value: string;
  source: string;
  source_id: string;
  expires_at: number | null;
  held: number;
}

export const storedGrants = (db: D1Database, orgId: string) =>
  all<GrantRow>(
    db,
    `SELECT key, kind, value, source, source_id, expires_at, held FROM org_entitlement_grants
     WHERE org_id = ? ORDER BY source, source_id, key`,
    [orgId],
  );

/** Rank of each `key` + JSON value of a flag or level, as the view reads it. */
export const valueRanks = async (db: D1Database): Promise<Map<string, number>> =>
  new Map(
    (
      await all<{ key: string; value: string; rank: number }>(
        db,
        'SELECT key, value, rank FROM entitlement_value_ranks',
      )
    ).map((r) => [`${r.key}\u0000${r.value}`, r.rank]),
  );

/**
 * Orgs a projection has work for: a pack grant that expired or lost its purchase, a started purchase with no
 * grant row, or a plan newer than the org's preset. Only orgs after `after` (an org id), so a caller can resume. Held rows count as projected, so they are not due.
 * An org in its back-off after a failed projection is due again at once when a person saves its entitlements (the
 * expiry job's own bump has no `updated_by`) or
 * a purchase or plan starts after the failure.
 */
export const dueOrgs = (db: D1Database, now: number, limit: number, after = '') =>
  all<{ org_id: string }>(
    db,
    `SELECT DISTINCT d.org_id FROM (
       SELECT x.org_id FROM (
       SELECT g.org_id FROM org_entitlement_grants g
       WHERE g.source = 'pack' AND ((g.expires_at IS NOT NULL AND g.expires_at <= ?)
         OR (g.source_id NOT LIKE 'event:%' AND NOT EXISTS (SELECT 1 FROM billing_purchases p WHERE p.id = g.source_id
              AND p.org_id = g.org_id AND p.status = 'active' AND p.starts_at <= ?)
         AND NOT EXISTS (SELECT 1 FROM catalog_overlays o JOIN billing_subscriptions s ON s.id = o.subscription_id
              WHERE 'overlay:' || o.id = g.source_id AND o.org_id = g.org_id AND s.status = 'active')))
       UNION
       SELECT o.org_id FROM catalog_overlays o
       JOIN billing_subscriptions s ON s.id = o.subscription_id AND s.status = 'active'
       WHERE o.entitlement_values <> '{}'
         AND NOT EXISTS (SELECT 1 FROM org_entitlement_grants g
              WHERE g.org_id = o.org_id AND g.source = 'pack' AND g.source_id = 'overlay:' || o.id)
       UNION
       SELECT g.org_id FROM org_entitlement_grants g
       WHERE g.source = 'catalog_notice' AND g.expires_at IS NOT NULL AND g.expires_at <= ?
       ) x
       UNION
       SELECT p.org_id FROM billing_purchases p
       JOIN catalog_addons a ON a.version = p.catalog_version AND a.id = p.addon_id AND a.grants <> '[]'
       WHERE p.status = 'active' AND p.starts_at <= ? AND (p.ends_at IS NULL OR p.ends_at > ?)
         AND NOT EXISTS (SELECT 1 FROM org_entitlement_grants g
              WHERE g.org_id = p.org_id AND g.source = 'pack' AND g.source_id = p.id)
       UNION
       SELECT s.org_id FROM billing_subscriptions s
       JOIN org_entitlements e ON e.org_id = s.org_id
       WHERE s.status = 'active' AND s.plan_id <> e.preset AND s.starts_at >= e.preset_set_at
       UNION
       SELECT e.org_id FROM event_passes e
       JOIN event_pass_bindings b ON b.event_pass_id = e.id AND b.kind = 'door_day'
       JOIN usage_day_bounds d ON d.org_id = e.org_id AND d.local_day = b.ref AND d.start_ms <= ? AND d.end_ms > ?
       WHERE e.status = 'active' AND NOT EXISTS (SELECT 1 FROM org_entitlement_grants g
         WHERE g.org_id = e.org_id AND g.source = 'pack' AND g.source_id = 'event:' || e.id || ':' || b.ref)
     ) d JOIN orgs o ON o.id = d.org_id
     JOIN org_entitlements oe ON oe.org_id = d.org_id AND (oe.projection_failed_at IS NULL OR oe.projection_failed_at <= ?
       OR (oe.updated_at > oe.projection_failed_at AND oe.updated_by IS NOT NULL)
       OR EXISTS (SELECT 1 FROM billing_purchases p WHERE p.org_id = d.org_id
         AND p.starts_at > oe.projection_failed_at AND p.starts_at <= ?)
       OR EXISTS (SELECT 1 FROM billing_subscriptions s WHERE s.org_id = d.org_id
         AND s.starts_at > oe.projection_failed_at AND s.starts_at <= ?))
     WHERE o.status = 'active' AND d.org_id > ? ORDER BY d.org_id LIMIT ?`,
    [now, now, now, now, now, now, now, now - BACKOFF_MS, now, now, after, limit],
  );

export interface PackRow {
  id: string;
  quantity: number;
  ends_at: number | null;
  grants: string;
  requires: string;
}

/** Purchases standing now with the grants and requirements their add-on declares in the version bought. */
export const standingPacks = (db: D1Database, orgId: string, now: number) =>
  all<PackRow>(
    db,
    `SELECT p.id, p.quantity, p.ends_at, a.grants, a.requires FROM billing_purchases p
     JOIN catalog_addons a ON a.version = p.catalog_version AND a.id = p.addon_id
     WHERE p.org_id = ? AND p.status = 'active' AND p.starts_at <= ?
       AND (p.ends_at IS NULL OR p.ends_at > ?) AND a.grants <> '[]' ORDER BY p.id`,
    [orgId, now, now],
  );

export interface ProjectionWrite {
  orgId: string;
  revision: number;
  now: number;
  /** Set when the plan moves the preset. */
  preset: { id: string; revision: number } | null;
  grants: readonly Omit<GrantRow, 'source'>[];
  /** The pack rows the projection read, so only the difference is written. */
  stored: readonly GrantRow[];
  /** Null when no effective value changed: the grants are stored with no revision and no audit row. */
  audit: AuditEntry | null;
}

/**
 * `billing.projection`: the org's pack grants (replaced whole, written first so the retention epoch triggers read
 * them), its revision and the audit row land in one batch, only while the revision is the one the projection read.
 */
export async function writeProjection(ctx: ServiceContext, w: ProjectionWrite): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: BILLING_PROJECTION_PURPOSE,
    job: 'billing-projection',
    orgId: w.orgId,
    tables: ['org_entitlements', 'org_entitlement_grants'],
    codes: { lineage: 'ENTITLEMENTS_CHANGED' },
  });
  writePackGrants(g, { stored: w.stored, desired: w.grants, now: w.now });
  // Pins the revision the held flags were computed against, journal or not.
  if (!w.audit)
    g.update('org_entitlements', {
      set: { updated_at: w.now, projection_failed_at: null },
      where: { revision: w.revision },
      require: 'one',
    });
  if (w.audit) {
    g.update('org_entitlements', {
      set: {
        ...(w.preset ? { preset: w.preset.id, preset_revision: w.preset.revision } : {}),
        updated_at: w.now,
        updated_by: null,
        projection_failed_at: null,
      },
      inc: ['revision'],
      where: { revision: w.revision },
      require: 'one',
    });
    grantedAudit(g, ctx, w.audit);
  }
  await g.commit();
}

/** Starts (`at`) or ends (null) the back-off of an org the projection could not resolve. */
export async function markProjection(
  ctx: ServiceContext,
  orgId: string,
  at: number | null,
): Promise<void> {
  const g = jobGrant(ctx, {
    purpose: BILLING_PROJECTION_PURPOSE,
    job: 'billing-projection',
    orgId,
    tables: ['org_entitlements'],
  });
  g.update('org_entitlements', { set: { projection_failed_at: at }, where: { revision: gte(0) } });
  await g.commit();
}
