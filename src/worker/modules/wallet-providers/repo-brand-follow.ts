import { all } from '../../platform/db.ts';

export interface BrandAwaitingOrg {
  id: string;
  mode: 'live' | 'test';
  enrolment_revision: number;
  credential_source_id: string;
  version_id: string;
}

/**
 * The org's brand Google enrolments that were never turned On or Off, of an active brand, unheld, with a live
 * unretired source, while the org enrolment is On. An admin's Off stays Off.
 */
export function brandsAwaitingOrg(db: D1Database, orgId: string): Promise<BrandAwaitingOrg[]> {
  return all<BrandAwaitingOrg>(
    db,
    `SELECT b.id, b.mode, b.enrolment_revision, b.credential_source_id, c.current_version_id AS version_id
     FROM wallet_provider_accounts b
     JOIN wallet_credentials c ON c.id = b.credential_source_id AND c.revoked_at IS NULL
       AND c.retired_at IS NULL AND c.current_version_id IS NOT NULL
     JOIN brands br ON br.id = b.brand_id AND br.status = 'active'
     JOIN wallet_provider_accounts o ON o.org_id = b.org_id AND o.mode = b.mode AND o.provider = b.provider
       AND o.brand_id IS NULL AND o.enabled_at IS NOT NULL AND o.revoked_at IS NULL AND o.platform_hold_at IS NULL
     WHERE b.org_id = ? AND b.provider = 'google' AND b.brand_id IS NOT NULL AND b.enabled_at IS NULL
       AND b.revoked_at IS NULL AND b.platform_hold_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM wallet_enrolment_events e WHERE e.account_id = b.id
         AND e.kind IN ('enable', 'disable'))`,
    [orgId],
  );
}
