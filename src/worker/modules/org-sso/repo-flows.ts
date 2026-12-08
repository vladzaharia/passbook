import type { Envelope } from '../../platform/crypto.ts';
import { batch, first, run, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';

export type FlowPurpose = 'sign_in' | 'test' | 'step_up';

export interface FlowRow {
  org_id: string;
  config_version: number;
  issuer: string;
  client_id: string;
  nonce: string;
  code_verifier: string;
  redirect_path: string | null;
  purpose: FlowPurpose;
  user_id: string | null;
}

export async function insertFlow(
  db: D1Database,
  f: {
    stateHash: string;
    orgId: string;
    configVersion: number;
    issuer: string;
    clientId: string;
    nonce: string;
    verifier: string;
    redirectPath: string | null;
    bindingHash: string;
    purpose: FlowPurpose;
    userId: string | null;
    expiresAt: number;
  },
): Promise<void> {
  await run(
    db,
    `INSERT INTO org_sso_flows (state_hash, org_id, config_version, issuer, client_id, nonce, code_verifier,
       redirect_path, browser_binding_hash, purpose, user_id, expires_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      f.stateHash,
      f.orgId,
      f.configVersion,
      f.issuer,
      f.clientId,
      f.nonce,
      f.verifier,
      f.redirectPath,
      f.bindingHash,
      f.purpose,
      f.userId,
      f.expiresAt,
    ],
  );
}

/** Single use: the row is gone once returned. A wrong browser binding consumes nothing. */
export const consumeFlow = (db: D1Database, stateHash: string, bindingHash: string, now: number) =>
  first<FlowRow>(
    db,
    `DELETE FROM org_sso_flows WHERE state_hash = ? AND browser_binding_hash = ? AND expires_at > ?
     RETURNING org_id, config_version, issuer, client_id, nonce, code_verifier, redirect_path, purpose, user_id`,
    [stateHash, bindingHash, now],
  );

interface SecretRow {
  id: string;
  kek_version: number;
  iv: ArrayBuffer | Uint8Array;
  wrapped_dek: ArrayBuffer | Uint8Array;
  ciphertext: ArrayBuffer | Uint8Array;
}

/** The sealed client secret of the org's config, for the token request only. */
export async function getSealedSecret(
  db: D1Database,
  orgId: string,
): Promise<{ configId: string; envelope: Envelope } | null> {
  const row = await first<SecretRow>(
    db,
    'SELECT id, kek_version, iv, wrapped_dek, ciphertext FROM org_sso_configs WHERE org_id = ?',
    [orgId],
  );
  if (!row) return null;
  return {
    configId: row.id,
    envelope: {
      kekVersion: row.kek_version,
      iv: new Uint8Array(row.iv),
      wrappedDek: new Uint8Array(row.wrapped_dek),
      ciphertext: new Uint8Array(row.ciphertext),
    },
  };
}

/** True while the org has this domain verified, not suspended, and checked since `since`. */
export async function domainCurrent(
  db: D1Database,
  orgId: string,
  domain: string,
  since: number,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT 1 AS n FROM org_sso_domains WHERE org_id = ? AND domain = ? AND verified_at IS NOT NULL
       AND suspended_at IS NULL AND last_ok_at >= ?`,
    [orgId, domain, since],
  );
  return row !== null;
}

export const identityUser = (db: D1Database, orgId: string, issuer: string, subject: string) =>
  first<{ user_id: string }>(
    db,
    'SELECT user_id FROM org_sso_identities WHERE org_id = ? AND issuer = ? AND subject = ?',
    [orgId, issuer, subject],
  );

/** The subject this person is linked to in the org under the issuer, if any. */
export const subjectOf = (db: D1Database, orgId: string, issuer: string, userId: string) =>
  first<{ subject: string }>(
    db,
    'SELECT subject FROM org_sso_identities WHERE org_id = ? AND issuer = ? AND user_id = ?',
    [orgId, issuer, userId],
  );

/** Links a subject to a person with the audit row, in one batch. False when the subject was linked already. */
export async function linkIdentity(
  ctx: ServiceContext,
  l: { orgId: string; issuer: string; subject: string; userId: string; now: number },
  audit: AuditEntry,
): Promise<boolean> {
  const db = ctx.env.DB;
  const [done] = await batch(db, [
    stmt(
      db,
      `INSERT INTO org_sso_identities (org_id, issuer, subject, user_id, created_at, last_sign_in_at)
       VALUES (?, ?, ?, ?, ?, ?) ON CONFLICT (org_id, issuer, subject) DO NOTHING`,
      [l.orgId, l.issuer, l.subject, l.userId, l.now, l.now],
    ),
    auditStmtWhere(
      db,
      ctx,
      audit,
      'EXISTS (SELECT 1 FROM org_sso_identities WHERE org_id = ? AND issuer = ? AND subject = ? AND user_id = ? AND created_at = ?)',
      [l.orgId, l.issuer, l.subject, l.userId, l.now],
    ),
  ]);
  return (done?.meta.changes ?? 0) > 0;
}

export const touchIdentity = (
  db: D1Database,
  orgId: string,
  issuer: string,
  subject: string,
  now: number,
) =>
  run(
    db,
    'UPDATE org_sso_identities SET last_sign_in_at = ? WHERE org_id = ? AND issuer = ? AND subject = ?',
    [now, orgId, issuer, subject],
  );

/** A passed test: draft goes to tested, any other state keeps its own; always at the version the flow started under. */
export async function markTested(
  ctx: ServiceContext,
  m: { orgId: string; version: number; by: string; now: number },
  audit: AuditEntry,
): Promise<boolean> {
  const db = ctx.env.DB;
  const [done] = await batch(db, [
    stmt(
      db,
      `UPDATE org_sso_configs SET tested_at = ?, tested_by = ?,
         state = CASE WHEN state = 'draft' THEN 'tested' ELSE state END
       WHERE org_id = ? AND version = ? AND state IN ('draft', 'tested', 'enabled', 'enforced')`,
      [m.now, m.by, m.orgId, m.version],
    ),
    auditStmtWhere(
      db,
      ctx,
      audit,
      'EXISTS (SELECT 1 FROM org_sso_configs WHERE org_id = ? AND version = ? AND tested_at = ? AND tested_by = ?)',
      [m.orgId, m.version, m.now, m.by],
    ),
  ]);
  return (done?.meta.changes ?? 0) > 0;
}

export const orgBySlug = (db: D1Database, slug: string) =>
  first<{ id: string }>(db, "SELECT id FROM orgs WHERE slug = ? AND status = 'active'", [slug]);

export const orgSlug = async (db: D1Database, orgId: string): Promise<string | null> =>
  (await first<{ slug: string }>(db, 'SELECT slug FROM orgs WHERE id = ?', [orgId]))?.slug ?? null;

export const BINDING_PENDING = 'pending';

/** A test flow's one browser claim: only a flow still waiting for its browser takes a binding. */
export const claimTestFlow = (
  db: D1Database,
  stateHash: string,
  bindingHash: string,
  now: number,
) =>
  first<Pick<FlowRow, 'nonce' | 'code_verifier'>>(
    db,
    `UPDATE org_sso_flows SET browser_binding_hash = ?
     WHERE state_hash = ? AND browser_binding_hash = '${BINDING_PENDING}' AND purpose = 'test' AND expires_at > ?
     RETURNING nonce, code_verifier`,
    [bindingHash, stateHash, now],
  );

/**
 * True when the person belongs to the org's reach: an active membership, an open invitation to this address, or a
 * live developer sponsorship.
 */
export async function reachableBy(
  db: D1Database,
  orgId: string,
  userId: string | null,
  email: string,
  now: number,
): Promise<boolean> {
  const row = await first<{ n: number }>(
    db,
    `SELECT 1 AS n WHERE EXISTS (SELECT 1 FROM org_invitations WHERE org_id = ? AND lower(email) = ?
         AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > ?)
       OR EXISTS (SELECT 1 FROM org_memberships WHERE org_id = ? AND user_id = ? AND revoked_at IS NULL)
       OR EXISTS (SELECT 1 FROM developer_sponsors WHERE org_id = ? AND user_id = ? AND ended_at IS NULL)`,
    [orgId, email, now, orgId, userId, orgId, userId],
  );
  return row !== null;
}
