import { jobGrant } from '../../platform/authority.ts';
import { entitled } from '../../platform/authority-entitled.ts';
import { maxNow } from '../../platform/authority-expr.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { type PendingCertificate, pendingCertificateStmts } from './repo-certificates.ts';
import { OPEN_STATES } from './repo-runs.ts';

export interface ProvisioningIdentity {
  id: string;
  /** Null for a platform identity. */
  orgId: string | null;
  /** The brand the identity signs for; null is the organization itself. */
  brandId?: string | null;
  label: string;
  passTypeIdentifier: string;
  teamIdentifier: string;
  handle: string | null;
  provenance: 'managed' | 'platform';
  purpose: 'passes' | 'device_test';
  ascPassTypeId: string;
  nfcEnabled: boolean;
  pending: PendingCertificate;
  now: number;
}

/**
 * The managed or platform identity before it has a certificate: the pending key is its credential,
 * `issuing` is 0 and nothing defaults to it, so nothing signs with it until activation.
 */
export async function insertProvisioningIdentity(
  db: D1Database,
  p: ProvisioningIdentity,
): Promise<void> {
  const pending = pendingCertificateStmts(db, p.pending);
  await batch(db, [
    pending.credential,
    stmt(
      db,
      `INSERT INTO signing_identities
         (id, org_id, brand_id, label, pass_type_identifier, team_identifier, source, credential_id, nfc_enabled,
          is_default, issuing, provenance, purpose, rotation, handle, asc_pass_type_id, asc_account, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 'db', ?, ?, 0, 0, ?, ?, 'auto', ?, ?, 'platform', ?)`,
      [
        p.id,
        p.orgId,
        p.brandId ?? null,
        p.label,
        p.passTypeIdentifier,
        p.teamIdentifier,
        p.pending.credential.id,
        p.nfcEnabled,
        p.provenance,
        p.purpose,
        p.handle,
        p.ascPassTypeId,
        p.now,
      ],
    ),
    pending.history,
  ]);
}

export interface ManagedState {
  id: string;
  org_id: string | null;
  cert_pem: string | null;
  rotation: 'auto' | 'csr' | 'manual';
  next_rotation_at: number | null;
  asc_pass_type_id: string | null;
  handle: string | null;
}

export function getManagedState(db: D1Database, id: string): Promise<ManagedState | null> {
  return first<ManagedState>(
    db,
    `SELECT id, org_id, cert_pem, rotation, next_rotation_at, asc_pass_type_id, handle
     FROM signing_identities WHERE id = ?`,
    [id],
  );
}

/** The live managed identity of an org brand (null: the org itself), with or without a certificate yet. */
export function managedIdentityOf(
  db: D1Database,
  orgId: string,
  brandId: string | null = null,
): Promise<{ id: string; pass_type_identifier: string; cert_pem: string | null } | null> {
  return first(
    db,
    `SELECT id, pass_type_identifier, cert_pem FROM signing_identities
     WHERE org_id = ? AND brand_id IS ? AND provenance = 'managed' AND retired_at IS NULL
     ORDER BY cert_pem IS NULL, created_at, id LIMIT 1`,
    [orgId, brandId],
  );
}

export function identityByPassType(db: D1Database, passTypeIdentifier: string) {
  return first<{ id: string; org_id: string | null; brand_id: string | null }>(
    db,
    'SELECT id, org_id, brand_id FROM signing_identities WHERE pass_type_identifier = ?',
    [passTypeIdentifier],
  );
}

/** The row for a pass type with its certificate, to tell a set-up platform slot from an empty one. */
export function identityCertByPassType(db: D1Database, passTypeIdentifier: string) {
  return first<{ id: string; org_id: string | null; cert_pem: string | null }>(
    db,
    'SELECT id, org_id, cert_pem FROM signing_identities WHERE pass_type_identifier = ?',
    [passTypeIdentifier],
  );
}

export async function setAscPassTypeId(db: D1Database, id: string, ascPassTypeId: string) {
  await run(
    db,
    "UPDATE signing_identities SET asc_pass_type_id = ?, asc_account = COALESCE(asc_account, 'platform') WHERE id = ?",
    [ascPassTypeId, id],
  );
}

export async function setNextRotation(db: D1Database, id: string, at: number) {
  await run(db, 'UPDATE signing_identities SET next_rotation_at = ? WHERE id = ?', [at, id]);
}

/** Opens a freshly activated identity to new passes. Idempotent. */
export async function openIdentity(db: D1Database, id: string) {
  await run(db, 'UPDATE signing_identities SET issuing = 1 WHERE id = ? AND issuing = 0', [id]);
}

/** New passes of the org sign with this identity. Existing passes keep their own `identity_id`. */
export async function setOrgDefaultIdentity(
  ctx: ServiceContext,
  orgId: string,
  identityId: string,
): Promise<void> {
  const g = jobGrant(ctx, {
    job: 'identity-provision',
    purpose: 'org.job.identity_default',
    orgId,
    target: identityId,
    tables: ['orgs'],
    checks: [entitled('identity.managed')],
    codes: { stale: 'IDENTITY_CHANGED', config: 'IDENTITY_CHANGED' },
  });
  g.update('orgs', {
    set: { default_identity_id: identityId, updated_at: maxNow(ctx.clock.now()) },
    where: {},
  });
  await g.commit();
}

export interface DueIdentity {
  id: string;
  org_id: string | null;
}

/** Any managed Apple row of this org and brand was ever retired. */
export async function managedIdentityRetired(
  db: D1Database,
  orgId: string,
  brandId: string | null,
): Promise<boolean> {
  const brandFilter = brandId === null ? 'brand_id IS NULL' : 'brand_id = ?';
  return (
    (await first(
      db,
      `SELECT 1 AS x FROM signing_identities
       WHERE org_id = ? AND provenance = 'managed' AND retired_at IS NOT NULL AND ${brandFilter} LIMIT 1`,
      brandId === null ? [orgId] : [orgId, brandId],
    )) !== null
  );
}

/** Days a retired identity may sit with no active pass and no device before renewal stops. */
export const DORMANT_AFTER_MS = 90 * 86_400_000;

/**
 * Auto identities past their rotation time with no open rotate run. A retired identity keeps renewing while in
 * use (an active pass or a device registration); retired for 90 days with neither it is dormant and skipped.
 */
export function dueRotations(db: D1Database, now: number, limit: number): Promise<DueIdentity[]> {
  return all<DueIdentity>(
    db,
    `SELECT s.id, s.org_id FROM signing_identities s
     WHERE s.rotation = 'auto' AND s.next_rotation_at IS NOT NULL AND s.next_rotation_at <= ?
       AND s.cert_pem IS NOT NULL
       AND NOT (s.retired_at IS NOT NULL AND s.retired_at <= ?
         AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.identity_id = s.id AND p.status = 'active' AND p.deleted_at IS NULL)
         AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.identity_id = s.id AND d.updated_at > ?))
       AND NOT EXISTS (SELECT 1 FROM identity_runs r
         WHERE r.target_type = 'identity' AND r.target_id = s.id AND r.kind = 'rotate'
           AND r.state IN ('queued', 'running', 'waiting'))
     ORDER BY s.next_rotation_at, s.id LIMIT ?`,
    [now, now - DORMANT_AFTER_MS, now - DORMANT_AFTER_MS, limit],
  );
}

/** Stamps `dormant_at` on retired identities that are dormant now and were not before; the UPDATE is the once-only guard. */
export function markDormantRows(
  db: D1Database,
  now: number,
): Promise<{ id: string; org_id: string | null; brand_id: string | null }[]> {
  const cutoff = now - DORMANT_AFTER_MS;
  return all(
    db,
    `UPDATE signing_identities SET dormant_at = ?
     WHERE retired_at IS NOT NULL AND retired_at <= ? AND dormant_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM passes p WHERE p.identity_id = signing_identities.id AND p.status = 'active' AND p.deleted_at IS NULL)
       AND NOT EXISTS (SELECT 1 FROM devices d WHERE d.identity_id = signing_identities.id AND d.updated_at > ?)
     RETURNING id, org_id, brand_id`,
    [now, cutoff, cutoff],
  );
}

export interface AutoIdentity {
  id: string;
  org_id: string | null;
  label: string;
  pass_type_identifier: string;
  not_after: number;
}

/** Auto identities that expire before `before`: the failure ladder's input. */
export function autoIdentitiesExpiring(db: D1Database, before: number): Promise<AutoIdentity[]> {
  return all<AutoIdentity>(
    db,
    `SELECT id, org_id, label, pass_type_identifier, not_after FROM signing_identities
     WHERE rotation = 'auto' AND cert_pem IS NOT NULL AND not_after IS NOT NULL AND not_after <= ?
     ORDER BY not_after, id`,
    [before],
  );
}

/**
 * Active platform admins that can receive mail (the break-glass account has a reserved address). `last_roles` moves
 * only at sign-in, so an admin Polaris ID has demoted or disabled (an open drift row) is left out until it resolves.
 * When that leaves no one (a feed fault files drift for every admin), the unfiltered list answers: an alert reaches
 * someone.
 */
export async function platformAdminEmails(db: D1Database): Promise<string[]> {
  const drifted = `
         AND NOT EXISTS (SELECT 1 FROM idp_drift d
           WHERE d.kind IN ('admin_changed', 'disabled_in_idp') AND d.resolved_at IS NULL
             AND (d.user_id = users.id OR d.subject IN (SELECT subject FROM auth_identities WHERE user_id = users.id)))`;
  const query = (skipDrifted: boolean) =>
    all<{ primary_email: string }>(
      db,
      `SELECT primary_email FROM users
       WHERE status = 'active' AND primary_email IS NOT NULL AND primary_email NOT LIKE '%.invalid'
         AND EXISTS (SELECT 1 FROM json_each(last_roles) r WHERE r.type = 'text' AND r.value = 'admin')${skipDrifted ? drifted : ''}
       ORDER BY primary_email`,
    );
  const filtered = await query(true);
  return (filtered.length > 0 ? filtered : await query(false)).map((r) => r.primary_email);
}

/**
 * Managed identities of one provider the org holds: issued Apple Pass Type IDs, or Google issuers that are neither
 * retired nor revoked plus open issuer runs that have not produced one yet. `exceptBrandId` leaves out the open run
 * of that brand (null: the organization), so a start can retry its own failed run.
 */
export async function managedIdentityCount(
  db: D1Database,
  orgId: string,
  provider: 'apple' | 'google',
  exceptBrandId?: string | null,
): Promise<number> {
  const except = exceptBrandId === undefined ? '' : ' AND r.brand_id IS NOT ?';
  const row =
    provider === 'apple'
      ? await first<{ n: number }>(
          db,
          `SELECT COUNT(*) AS n FROM signing_identities
           WHERE org_id = ? AND provenance = 'managed' AND cert_pem IS NOT NULL AND retired_at IS NULL`,
          [orgId],
        )
      : await first<{ n: number }>(
          db,
          `SELECT (SELECT COUNT(*) FROM wallet_credentials
             WHERE scope = 'org' AND org_id = ? AND provider = 'google' AND provenance = 'managed'
               AND revoked_at IS NULL AND retired_at IS NULL)
           + (SELECT COUNT(*) FROM identity_runs r
             WHERE r.org_id = ? AND r.provider = 'google' AND r.kind = 'provision'
               AND r.state IN ${OPEN_STATES}${except}
               AND NOT EXISTS (SELECT 1 FROM wallet_credentials c
                 WHERE c.scope = 'org' AND c.org_id = r.org_id AND c.provider = 'google'
                   AND c.provenance = 'managed' AND c.brand_id IS r.brand_id
                   AND c.revoked_at IS NULL AND c.retired_at IS NULL)) AS n`,
          [orgId, orgId, ...(exceptBrandId === undefined ? [] : [exceptBrandId])],
        );
  return row?.n ?? 0;
}
