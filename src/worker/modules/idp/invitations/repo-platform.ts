import { all, batch, first, run, type SqlValue, stmt } from '../../../platform/db.ts';
import type { Fragment } from '../../../platform/repo-api-key-sql.ts';
import type { ServiceContext } from '../../../platform/service-context.ts';
import { auditStmt } from '../../audit/repo.ts';
import type { AuditEntry } from '../../audit/types.ts';
import { platformInviteStands } from '../repo-key-creator.ts';
import { columns, type MoreOrg, type NewOrgSpec, type PlatformRow } from './repo-platform-row.ts';

export type { PlatformRow } from './repo-platform-row.ts';

// A platform invitation's person holds no membership, so no grant principal exists: like repo-writes.ts, every
// statement is fenced in SQL by the invitation being open. None of these tables is in the guarded set; the accept,
// which writes org tables, is in repo-provision-accept.ts.

export const platformByHash = (db: D1Database, hash: string, now: number) => {
  const c = columns(now);
  return first<PlatformRow>(db, `SELECT ${c.sql} FROM platform_invitations WHERE token_hash = ?`, [
    ...c.params,
    hash,
  ]);
};

export const platformById = (db: D1Database, id: string, now: number) => {
  const c = columns(now);
  return first<PlatformRow>(db, `SELECT ${c.sql} FROM platform_invitations WHERE id = ?`, [
    ...c.params,
    id,
  ]);
};

export type PlatformState = 'pending' | 'accepted' | 'expired' | 'revoked';

const STATE_SQL: Record<PlatformState, string> = {
  accepted: 'accepted_at IS NOT NULL',
  revoked: 'accepted_at IS NULL AND (revoked_at IS NOT NULL OR creator_dead = 1 OR org_ended = 1)',
  expired:
    'accepted_at IS NULL AND revoked_at IS NULL AND creator_dead = 0 AND org_ended = 0 AND claim_until <= ?',
  pending:
    'accepted_at IS NULL AND revoked_at IS NULL AND creator_dead = 0 AND org_ended = 0 AND claim_until > ?',
};

/** Newest first, from `since`, after `after` (created_at, id) when set: what the console lists. */
export const listPlatform = (
  db: D1Database,
  q: {
    since: number;
    limit: number;
    now: number;
    state?: PlatformState;
    after?: { createdAt: number; id: string };
  },
) => {
  const c = columns(q.now);
  const where = ['created_at >= ?'];
  const params: SqlValue[] = [...c.params, q.since];
  if (q.after) {
    where.push('(created_at < ? OR (created_at = ? AND id > ?))');
    params.push(q.after.createdAt, q.after.createdAt, q.after.id);
  }
  if (q.state) {
    where.push(STATE_SQL[q.state]);
    if (q.state === 'pending' || q.state === 'expired') params.push(q.now);
  }
  return all<PlatformRow>(
    db,
    `SELECT ${c.sql} FROM platform_invitations WHERE ${where.join(' AND ')} ORDER BY created_at DESC, id LIMIT ?`,
    [...params, q.limit],
  );
};

/** Ends the open invitations a key made, as the key is revoked. */
export async function revokePlatformOfKey(db: D1Database, keyId: string, now: number) {
  return run(
    db,
    `UPDATE platform_invitations SET revoked_at = ?
     WHERE created_by_key = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
    [now, keyId],
  );
}

/** An invitation that can still be used: open, inside the claim window, still standing. One definition for `openFor` and access requests. */
export function platformOpenSql(alias: string, now: number): Fragment {
  const stands = platformInviteStands(alias, now);
  return {
    sql: `${alias}.revoked_at IS NULL AND ${alias}.accepted_at IS NULL AND ${alias}.claim_until > ? AND ${stands.sql}`,
    params: [now, ...stands.params],
  };
}

/** Invitations to `email` other than `id` that can still be used. */
function openFor(email: string, id: string, now: number) {
  const open = platformOpenSql('o', now);
  return {
    sql: `SELECT o.id FROM platform_invitations o WHERE o.email = ? AND o.id != ? AND ${open.sql}`,
    params: [email, id, ...open.params],
  };
}

/** An invitation to this address that can still be used. */
export const openPlatformFor = (db: D1Database, email: string, now: number) => {
  const open = openFor(email, '', now);
  return first<{ id: string }>(db, open.sql, open.params);
};

/** The insert's closing check: a second open invitation to one address (two sends at once) aborts the batch. */
/** The failure of a batch guard written as `json('{')`. */
export const isGuardAbort = (error: unknown): boolean =>
  error instanceof Error && /malformed JSON/i.test(`${error.message} ${String(error.cause)}`);

export async function secondOpen(
  db: D1Database,
  email: string,
  now: number,
  error: unknown,
): Promise<boolean> {
  if (!isGuardAbort(error)) return false;
  // Any other malformed-JSON failure leaves no open invitation to the address: that is not this guard.
  return (await openPlatformFor(db, email, now)) !== null;
}

/** Display names of live groups by key; a key missing from the map is not a live group. */
export async function groupNames(
  db: D1Database,
  keys: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  for (const key of keys) {
    const row = await first<{ friendly_name: string }>(
      db,
      'SELECT friendly_name FROM idp_groups WHERE key = ? AND deleted_at IS NULL',
      [key],
    );
    if (row) out.set(key, row.friendly_name);
  }
  return out;
}

export interface NewPlatform {
  id: string;
  email: string;
  hash: string;
  groups: readonly string[];
  developer: boolean;
  personal: boolean;
  platformAdmin?: boolean;
  name?: string | null;
  /** Existing org: the paired org invitation, inserted before this row. */
  orgInvitationId?: string | null;
  newOrg?: NewOrgSpec | null;
  /** The first org also links the person as scan staff. */
  orgStaff?: boolean;
  /** The orgs past the first. */
  moreOrgs?: readonly MoreOrg[];
  createdByUser: string | null;
  createdByKey: string | null;
  now: number;
  expires: number;
  /** The window to finish after a setup or claim starts here, a day past `expires`. */
  claimUntil: number;
  accessRequestId?: string | null;
}

/**
 * The row and its audit entry in one batch. A group that is not live is refused by a trigger; another open invitation
 * to the address, written meanwhile, stops the batch (json('{') is malformed): see `secondOpen`.
 */
export async function insertPlatform(
  ctx: ServiceContext,
  n: NewPlatform,
  audit: AuditEntry,
  extra: D1PreparedStatement[] = [],
): Promise<void> {
  const db = ctx.env.DB;
  const open = openFor(n.email, n.id, n.now);
  await batch(db, [
    stmt(
      db,
      `INSERT INTO platform_invitations (id, email, token_hash, groups, developer, personal, platform_admin, name,
         org_invitation_id, new_org, org_staff, more_orgs, created_by_user, created_by_key, created_at, expires_at, claim_until, access_request_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        n.id,
        n.email,
        n.hash,
        JSON.stringify(n.groups),
        n.developer ? 1 : 0,
        n.personal ? 1 : 0,
        n.platformAdmin ? 1 : 0,
        n.name ?? null,
        n.orgInvitationId ?? null,
        n.newOrg ? JSON.stringify(n.newOrg) : null,
        n.orgStaff ? 1 : 0,
        n.moreOrgs?.length ? JSON.stringify(n.moreOrgs) : null,
        n.createdByUser,
        n.createdByKey,
        n.now,
        n.expires,
        n.claimUntil,
        n.accessRequestId ?? null,
      ],
    ),
    auditStmt(db, ctx, audit),
    stmt(db, `SELECT json('{') WHERE EXISTS (${open.sql})`, open.params),
    ...extra,
  ]);
}

/** True when an open invitation was revoked. */
export async function revokePlatform(db: D1Database, id: string, now: number): Promise<boolean> {
  return (
    (
      await run(
        db,
        'UPDATE platform_invitations SET revoked_at = ? WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL',
        [now, id],
      )
    ).changes > 0
  );
}

/** A setup or a claim moves the window to at least this; a trigger refuses a decrease. */
export const widenPlatformWindow = (db: D1Database, id: string, until: number) =>
  run(
    db,
    `UPDATE platform_invitations SET claim_until = max(claim_until, ?)
     WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
    [until, id],
  );

/** Records a signup token id (a trigger caps three per invitation) and moves the window out, with the audit row. */
export async function insertPlatformSetup(
  ctx: ServiceContext,
  s: { invitationId: string; tokenId: string; now: number; expires: number; claimUntil: number },
  audit: AuditEntry,
): Promise<void> {
  const db = ctx.env.DB;
  await batch(db, [
    stmt(
      db,
      'INSERT INTO platform_invitation_setups (idp_token_id, invitation_id, created_at, expires_at) VALUES (?, ?, ?, ?)',
      [s.tokenId, s.invitationId, s.now, s.expires],
    ),
    stmt(
      db,
      `UPDATE platform_invitations SET claim_until = max(claim_until, ?)
       WHERE id = ? AND accepted_at IS NULL AND revoked_at IS NULL`,
      [s.claimUntil, s.invitationId],
    ),
    auditStmt(db, ctx, audit),
  ]);
}

/** The user who made an API key, for a grant that must name a user. */
export async function keyOwner(db: D1Database, keyId: string): Promise<string | null> {
  const row = await first<{ created_by: string | null }>(
    db,
    'SELECT created_by FROM api_keys WHERE id = ?',
    [keyId],
  );
  return row?.created_by ?? null;
}

/** A slug in use by an org or by another pending provision. */
export async function orgSlugTaken(
  db: D1Database,
  slug: string,
  replacing: string | null,
): Promise<boolean> {
  const row = await first<{ ok: number }>(
    db,
    `SELECT 1 AS ok WHERE EXISTS (SELECT 1 FROM orgs WHERE slug = ?)
       OR EXISTS (SELECT 1 FROM platform_invitations WHERE (json_extract(new_org, '$.slug') = ?
         OR EXISTS (SELECT 1 FROM json_each(more_orgs) j WHERE json_extract(j.value, '$.slug') = ?))
         AND accepted_at IS NULL AND revoked_at IS NULL AND id IS NOT ?)`,
    [slug, slug, slug, replacing],
  );
  return row !== null;
}

const SUFFIX_MAX = 20;

/** The first suffix from `from` whose slug no org holds: 0 for the slug itself, else N in `slug-N` (N from 2). */
export async function freeSlugSuffix(
  db: D1Database,
  slug: string,
  from: number,
): Promise<number | null> {
  const taken = new Set(
    (
      await all<{ slug: string }>(db, 'SELECT slug FROM orgs WHERE slug = ? OR slug GLOB ?', [
        slug,
        `${slug}-[1-9]*`,
      ])
    ).map((o) => o.slug),
  );
  for (let n = Math.max(from, 0); n <= SUFFIX_MAX; n++) {
    if (n === 1) continue;
    if (!taken.has(n === 0 ? slug : `${slug}-${n}`)) return n;
  }
  return null;
}
