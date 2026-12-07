import type { Envelope } from '../../platform/crypto.ts';
import { all, batch, first, run, stmt } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { auditStmt, auditStmtWhere } from '../audit/repo.ts';
import type { AuditEntry } from '../audit/types.ts';

export interface TokenRow {
  id: string;
  org_id: string;
  created_at: number;
  last_used_at: number | null;
}

/** A new current token: the previous one is revoked in the same batch, so an org never holds two. */
export async function insertToken(
  ctx: ServiceContext,
  row: { id: string; orgId: string; hash: string; envelope: Envelope; by: string; now: number },
  audit: AuditEntry,
): Promise<void> {
  const db = ctx.env.DB;
  await batch(db, [
    stmt(db, 'UPDATE org_scim_tokens SET revoked_at = ? WHERE org_id = ? AND revoked_at IS NULL', [
      row.now,
      row.orgId,
    ]),
    stmt(
      db,
      `INSERT INTO org_scim_tokens (id, org_id, token_hash, kek_version, iv, wrapped_dek, ciphertext, created_by, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        row.id,
        row.orgId,
        row.hash,
        row.envelope.kekVersion,
        row.envelope.iv,
        row.envelope.wrappedDek,
        row.envelope.ciphertext,
        row.by,
        row.now,
      ],
    ),
    auditStmt(db, ctx, audit),
  ]);
}

/** True when an active token was revoked. */
export async function revokeToken(
  ctx: ServiceContext,
  orgId: string,
  now: number,
  audit: AuditEntry,
): Promise<boolean> {
  const db = ctx.env.DB;
  const [done] = await batch(db, [
    stmt(db, 'UPDATE org_scim_tokens SET revoked_at = ? WHERE org_id = ? AND revoked_at IS NULL', [
      now,
      orgId,
    ]),
    auditStmtWhere(
      db,
      ctx,
      audit,
      'EXISTS (SELECT 1 FROM org_scim_tokens WHERE org_id = ? AND revoked_at = ?)',
      [orgId, now],
    ),
  ]);
  return (done?.meta.changes ?? 0) > 0;
}

/** The id of the org's live token, for the audit row of its revocation. */
export async function liveTokenId(db: D1Database, orgId: string): Promise<string | null> {
  const row = await first<{ id: string }>(
    db,
    'SELECT id FROM org_scim_tokens WHERE org_id = ? AND revoked_at IS NULL',
    [orgId],
  );
  return row?.id ?? null;
}

/** The active token of an active org with this hash. */
export function activeToken(db: D1Database, orgId: string, hash: string) {
  return first<TokenRow>(
    db,
    `SELECT t.id, t.org_id, t.created_at, t.last_used_at FROM org_scim_tokens t
     JOIN orgs o ON o.id = t.org_id AND o.status = 'active'
     WHERE t.org_id = ? AND t.token_hash = ? AND t.revoked_at IS NULL`,
    [orgId, hash],
  );
}

export const touchToken = (db: D1Database, id: string, now: number) =>
  run(db, 'UPDATE org_scim_tokens SET last_used_at = ? WHERE id = ?', [now, id]);

export interface LinkRow {
  org_id: string;
  scim_id: string;
  kind: 'user' | 'group';
  external_id: string | null;
  email: string | null;
  display_name: string | null;
  user_id: string | null;
  active: number;
  members: string;
  created_at: number;
  updated_at: number;
}

export const linkById = (db: D1Database, orgId: string, kind: string, scimId: string) =>
  first<LinkRow>(db, 'SELECT * FROM org_scim_links WHERE org_id = ? AND kind = ? AND scim_id = ?', [
    orgId,
    kind,
    scimId,
  ]);

export const userLinkByEmail = (db: D1Database, orgId: string, email: string) =>
  first<LinkRow>(
    db,
    "SELECT * FROM org_scim_links WHERE org_id = ? AND kind = 'user' AND email = ?",
    [orgId, email],
  );

export function listLinks(
  db: D1Database,
  orgId: string,
  kind: 'user' | 'group',
  match: { column: 'email' | 'external_id' | 'display_name'; value: string } | null,
  page: { offset: number; limit: number },
) {
  const where = match ? `AND ${match.column} = ?` : '';
  const extra = match ? [match.value] : [];
  return Promise.all([
    all<LinkRow>(
      db,
      `SELECT * FROM org_scim_links WHERE org_id = ? AND kind = ? ${where} ORDER BY created_at, scim_id LIMIT ? OFFSET ?`,
      [orgId, kind, ...extra, page.limit, page.offset],
    ),
    first<{ n: number }>(
      db,
      `SELECT COUNT(*) AS n FROM org_scim_links WHERE org_id = ? AND kind = ? ${where}`,
      [orgId, kind, ...extra],
    ),
  ]);
}

/** False when a link with this userName or displayName already exists (a concurrent create lost the race). */
export const insertLink = async (db: D1Database, l: LinkRow): Promise<boolean> =>
  (
    await run(
      db,
      `INSERT INTO org_scim_links (org_id, scim_id, kind, external_id, email, display_name, user_id, active, members, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      [
        l.org_id,
        l.scim_id,
        l.kind,
        l.external_id,
        l.email,
        l.display_name,
        l.user_id,
        l.active,
        l.members,
        l.created_at,
        l.updated_at,
      ],
    )
  ).changes > 0;

export const updateLink = (
  db: D1Database,
  orgId: string,
  scimId: string,
  set: { display_name?: string | null; active?: number; members?: string; user_id?: string | null },
  now: number,
) => {
  const cols = Object.keys(set) as (keyof typeof set)[];
  return run(
    db,
    `UPDATE org_scim_links SET ${[...cols.map((c) => `${c} = ?`), 'updated_at = ?'].join(', ')} WHERE org_id = ? AND scim_id = ?`,
    [...cols.map((c) => set[c] ?? null), now, orgId, scimId],
  );
};

export const deleteLink = (db: D1Database, orgId: string, scimId: string) =>
  run(db, 'DELETE FROM org_scim_links WHERE org_id = ? AND scim_id = ?', [orgId, scimId]);

/** Reads only: writes to memberships and invitations go through `repo-grants.ts`. */
export const userByEmail = (db: D1Database, email: string) =>
  first<{ id: string }>(db, "SELECT id FROM users WHERE primary_email = ? AND status = 'active'", [
    email,
  ]);

/**
 * The org's active membership of whoever holds this address as a verified email or as a primary email, whatever
 * the account's status: a leaver whose account is disabled or who signs in with a secondary address still matches.
 */
export const memberByEmail = (db: D1Database, orgId: string, email: string) =>
  first<{ id: string; user_id: string; roles: string }>(
    db,
    `SELECT m.id, m.user_id, m.roles FROM org_memberships m
     WHERE m.org_id = ? AND m.revoked_at IS NULL
       AND (EXISTS (SELECT 1 FROM user_emails e WHERE e.user_id = m.user_id AND e.email = ?)
         OR EXISTS (SELECT 1 FROM users u WHERE u.id = m.user_id AND u.primary_email = ?))`,
    [orgId, email, email],
  );

export const activeMembershipOf = (db: D1Database, orgId: string, userId: string) =>
  first<{ id: string }>(
    db,
    'SELECT id FROM org_memberships WHERE org_id = ? AND user_id = ? AND revoked_at IS NULL',
    [orgId, userId],
  );

export const pendingInvitationId = (db: D1Database, orgId: string, email: string, now: number) =>
  first<{ id: string }>(
    db,
    `SELECT id FROM org_invitations WHERE org_id = ? AND email = ? AND revoked_at IS NULL
       AND accepted_at IS NULL AND expires_at > ?`,
    [orgId, email, now],
  );

export async function orgName(db: D1Database, orgId: string): Promise<string | null> {
  const row = await first<{ name: string }>(db, 'SELECT name FROM orgs WHERE id = ?', [orgId]);
  return row?.name ?? null;
}
