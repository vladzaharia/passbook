// The two candidate reads of the default enrolment job (enrolment-default.ts): orgs that should get a new org row, and
// job-created rows still waiting to turn On. Every prerequisite is part of the query, so a steady state returns nothing.
import { all } from '../../platform/db.ts';
import type { WalletProvider } from './instance-types.ts';

type Mode = 'live' | 'test';

export interface DefaultCreateCandidate {
  org_id: string;
}

export interface DefaultEnableCandidate {
  org_id: string;
  id: string;
  enrolment_revision: number;
}

/** Orders by the random tail of the id, starting after `pivot` and wrapping, so no fixed set of orgs always leads. */
const ROTATED = (col: string) => `(substr(${col}, -12) > ?) DESC, substr(${col}, -12), ${col}`;

/** An org that is active, not a developer org, on a plan with the provider, and has not blocked the channel. */
const ELIGIBLE_ORG = `o.status = 'active' AND o.kind != 'developer'
  AND EXISTS (SELECT 1 FROM org_entitlement_values v
    WHERE v.org_id = o.id AND v.key = 'wallet.' || ? AND v.value = '1')
  AND NOT EXISTS (SELECT 1 FROM settings s, json_each(s.value) j
    WHERE s.scope = 'org:' || o.id AND s.key = 'channels.blocked' AND j.value = ?)`;

/** Eligible orgs with no org-level row at all for the provider and mode: no legacy, revoked, held or org-sourced row. */
export function defaultCreateCandidates(
  db: D1Database,
  provider: WalletProvider,
  mode: Mode,
  limit: number,
  pivot: string,
): Promise<DefaultCreateCandidate[]> {
  return all<DefaultCreateCandidate>(
    db,
    `SELECT o.id AS org_id FROM orgs o
     WHERE ${ELIGIBLE_ORG}
       AND NOT EXISTS (SELECT 1 FROM wallet_provider_accounts a
         WHERE a.org_id = o.id AND COALESCE(a.brand_id, '') = '' AND a.mode = ? AND a.provider = ?)
     ORDER BY ${ROTATED('o.id')} LIMIT ?`,
    [provider, provider, mode, provider, pivot, limit],
  );
}

/**
 * Org rows still Off whose whole history is the job's own source event, on the platform credential `credentialId`
 * with a passing check of its current version since `since`.
 */
export function defaultEnableCandidates(
  db: D1Database,
  provider: WalletProvider,
  mode: Mode,
  credentialId: string,
  since: number,
  limit: number,
  pivot: string,
): Promise<DefaultEnableCandidate[]> {
  return all<DefaultEnableCandidate>(
    db,
    `SELECT a.org_id, a.id, a.enrolment_revision FROM wallet_provider_accounts a
     JOIN orgs o ON o.id = a.org_id
     JOIN wallet_credentials c ON c.id = a.credential_source_id AND c.scope = 'platform' AND c.id = ?
       AND c.revoked_at IS NULL
     WHERE a.mode = ? AND a.provider = ? AND a.brand_id IS NULL AND a.credential_id IS NULL
       AND a.enabled_at IS NULL AND a.revoked_at IS NULL AND a.platform_hold_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM wallet_enrolment_events e WHERE e.account_id = a.id
         AND NOT (e.kind = 'source' AND e.actor_type = 'system' AND e.reason IS 'default'))
       AND ${ELIGIBLE_ORG}
       AND EXISTS (SELECT 1 FROM wallet_credential_checks k WHERE k.credential_id = c.id
         AND k.version_id = c.current_version_id AND k.ok = 1 AND k.checked_at >= ?)
     ORDER BY ${ROTATED('a.org_id')} LIMIT ?`,
    [credentialId, mode, provider, provider, provider, since, pivot, limit],
  );
}
