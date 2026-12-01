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

/**
 * Trusted SQL naming the account a new Google instance of pass `passSql` takes (design 2.6): the pass brand's
 * enrolment while it is On, not held and its issuer not retired, else the org enrolment. NULL for an org with no
 * brand enrolment, whose new instances keep the head release's account. Every argument is trusted SQL.
 */
export const routedAccountSql = (
  passSql: string,
  orgSql: string,
  modeSql: string,
  providerSql: string,
) =>
  // Joins, not nested subqueries: this sits inside the upsert proof, near D1's expression-depth limit of 100.
  `SELECT ra.id FROM wallet_provider_accounts ra
    JOIN wallet_provider_accounts xa ON xa.org_id = ra.org_id AND xa.mode = ra.mode AND xa.provider = 'google'
      AND xa.brand_id IS NOT NULL
    LEFT JOIN passes bp ON bp.id = (${passSql})
    LEFT JOIN wallet_credentials rc ON rc.id = ra.credential_source_id
    WHERE (ra.org_id, ra.mode, ra.provider, (${providerSql})) = ((${orgSql}), (${modeSql}), 'google', 'google')
      AND (ra.brand_id IS NULL OR ra.brand_id = bp.brand_id AND ra.revoked_at IS NULL AND ra.platform_hold_at IS NULL
        AND ra.enabled_at IS NOT NULL AND rc.retired_at IS NULL AND rc.revoked_at IS NULL)
    ORDER BY ra.brand_id IS NULL LIMIT 1`;

/** The routed account of a new instance (`routedAccountSql`), and whether `brandRouteSql` admits `headAccountId`. */
export async function newInstanceRoute(
  db: D1Database,
  pass: { id: string; orgId: string; mode: 'live' | 'test' },
  provider: string,
  headAccountId: string | null,
): Promise<{ accountId: string | null; headRoutes: boolean }> {
  const row = await first<{ accountId: string | null; headRoutes: number }>(
    db,
    `SELECT (${routedAccountSql('r.pass_id', 'r.org_id', 'r.mode', 'r.provider')}) AS accountId,
      ${brandRouteSql('r')} AS headRoutes
     FROM (SELECT ? AS pass_id, ? AS org_id, ? AS mode, ? AS provider, ? AS account_id) r`,
    [pass.id, pass.orgId, pass.mode, provider, headAccountId],
  );
  return { accountId: row?.accountId ?? null, headRoutes: row?.headRoutes === 1 };
}
