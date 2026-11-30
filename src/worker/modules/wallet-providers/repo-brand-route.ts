import { first } from '../../platform/db.ts';

/** A brand issuer is retired or revoked: its enrolment makes no new objects, while existing ones update. */
const sourceRetired = (a: string) =>
  `EXISTS (SELECT 1 FROM wallet_credentials rc WHERE rc.id = ${a}.credential_source_id
    AND (rc.retired_at IS NOT NULL OR rc.revoked_at IS NOT NULL))`;

/**
 * The brand whose Google enrolment a candidate binds: the release's brand while its enrolment is On, not held,
 * and its issuer not retired; else NULL, the org enrolment. Samsung has no brand enrolments.
 */
export async function releaseBrandId(
  db: D1Database,
  scope: { orgId: string; mode: 'live' | 'test'; provider: string },
  brandId: string | null,
): Promise<string | null> {
  if (!brandId || scope.provider !== 'google') return null;
  const row = await first<{ id: string }>(
    db,
    `SELECT a.id FROM wallet_provider_accounts a WHERE a.org_id = ? AND a.mode = ?
      AND a.provider = 'google' AND a.brand_id = ? AND a.revoked_at IS NULL AND a.platform_hold_at IS NULL
      AND a.enabled_at IS NOT NULL AND NOT ${sourceRetired('a')}`,
    [scope.orgId, scope.mode, brandId],
  );
  return row ? brandId : null;
}

/**
 * Trusted SQL guard for a new instance `i`: a brand enrolment takes only its own brand's passes, and none once
 * its issuer is retired. The org enrolment takes any pass (the fallback). `account_id` never changes afterwards,
 * so a pass stays on its issuer.
 */
export const brandRouteSql = (i: string) =>
  `NOT EXISTS (SELECT 1 FROM wallet_provider_accounts ra WHERE ra.id = ${i}.account_id AND ra.brand_id IS NOT NULL
    AND (ra.brand_id IS NOT (SELECT rp.brand_id FROM passes rp WHERE rp.id = ${i}.pass_id) OR ${sourceRetired('ra')}))`;
