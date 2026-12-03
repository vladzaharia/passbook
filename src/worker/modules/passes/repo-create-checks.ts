import { type Check, rawCheck } from '../../platform/authority-checks.ts';
import { tenantCheck } from '../../platform/authority-cond.ts';
import { entitled, entitlementsOf, withinLimit } from '../../platform/entitlements.ts';
import { ForbiddenError } from '../../platform/errors.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { passJsonFeatures } from '../templates/version-features.ts';
import type { NewPassRow } from './repo-write-types.ts';

/** The mode's pass cap (`passes.live`, `passes.test`) over the passes the org holds: removed ones free their slot. */
export const passLimit = (mode: 'live' | 'test'): Check =>
  withinLimit(
    mode === 'live' ? 'passes.live' : 'passes.test',
    `SELECT COUNT(*) FROM passes p WHERE p.org_id = {org} AND p.mode = {mode}
      AND p.removed_at IS NULL AND p.deleted_at IS NULL AND p.test_data_quarantined = 0`,
  );

/**
 * Live passes also answer to the plan's monthly cap (`passes.issuedPerMonth`, a Stub limit) over the open
 * billing period's metered days, and to the issue pause the overage cap sets (`passes.issuePaused`). The month
 * is the org's own period; without a period row yet it is `fallbackMonth`, the org-zone month of `now`. A test pass is not metered.
 */
export const issueGateChecks = (
  mode: 'live' | 'test',
  now: number,
  fallbackMonth: string,
): Check[] =>
  mode === 'test'
    ? []
    : [
        withinLimit(
          'passes.issuedPerMonth',
          `SELECT COALESCE(SUM(d.quantity), 0) FROM usage_daily d
            WHERE d.org_id = {org} AND d.meter = 'passes_issued'
              AND substr(d.local_day, 1, 7) = COALESCE(
                (SELECT p.month FROM usage_periods p WHERE p.org_id = {org} AND p.start_ms <= ? AND p.end_ms > ?),
                ?)`,
          [now, now, fallbackMonth],
        ),
        tenantCheck(
          'entitlement',
          `COALESCE((SELECT v.value FROM org_entitlement_values v
              WHERE v.org_id = {org} AND v.key = 'passes.issuePaused'), '0') = '0'`,
        ),
      ];

/** The release the pass is built from is still the same generation, version, candidate and provider. */
export function releaseSnapshotCheck(row: NewPassRow): Check {
  return rawCheck(
    'release',
    `EXISTS (SELECT 1 FROM template_releases r WHERE r.id = ? AND r.generation = ?
        AND r.version = ? AND r.candidate_hash IS ? AND r.provider = ?)`,
    [
      row.release.id,
      row.release.generation,
      row.templateVersion,
      row.release.candidateHash,
      row.release.provider,
    ],
  );
}

/** An org release belongs to the grant's org; a platform release has no org. */
export function releaseOrgCheck(release: NewPassRow['release']): Check {
  return tenantCheck(
    'release',
    `EXISTS (SELECT 1 FROM template_releases r WHERE r.id = ? AND ${
      release.orgId === null ? 'r.org_id IS NULL' : 'r.org_id = {org}'
    })`,
    [release.id],
  );
}

/** The template is not a blueprint: the release head may serve old passes, never a new one. */
export function notBlueprintCheck(templateId: string): Check {
  return rawCheck(
    'release',
    'NOT EXISTS (SELECT 1 FROM templates t WHERE t.id = ? AND t.blueprint = 1)',
    [templateId],
  );
}

/**
 * The plan features the built pass uses (location and beacon relevance, a pass style), checked in the create
 * batch. Test passes are waived on this route; an existing pass is never re-checked, so it keeps updating
 * after a downgrade.
 */
export function passFeatureChecks(row: NewPassRow): Check[] {
  return passJsonFeatures(JSON.parse(row.passJson)).map(({ key, want }) =>
    entitled(key, want, { testWaived: true }),
  );
}

/**
 * After an `entitlement` refusal of a create: the 403 `OVERAGE_CAP_REACHED` when the org's issuing is paused,
 * else null. A diagnosis read after the rollback, like a limit's.
 */
export async function overageRefusal(
  ctx: ServiceContext,
  orgId: string,
): Promise<ForbiddenError | null> {
  const paused = (await entitlementsOf(ctx, orgId))['passes.issuePaused'] === 1;
  return paused
    ? new ForbiddenError(
        'Issuing is paused at the overage cap. Raise the cap or wait for the next period.',
        'OVERAGE_CAP_REACHED',
      )
    : null;
}
