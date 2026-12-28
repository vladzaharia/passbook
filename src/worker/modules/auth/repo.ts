import { normalizeEmail, UNVERIFIED_EMAIL_SUFFIX } from '../../../shared/email.ts';
import { deleteInBatches } from '../../platform/batched.ts';
import { pruneCounters } from '../../platform/counters.ts';
import { all, first, run, stmt } from '../../platform/db.ts';

type Db = D1Database;

export interface UserRow {
  id: string;
  name: string | null;
  primary_email: string;
  status: 'active' | 'disabled';
  created_at: number;
  last_login_at: number | null;
  last_roles: string;
  /** The session strength that last moved the primary email; null: never moved. */
  primary_set_amr: 'oidc' | 'magic_link' | 'breakglass' | null;
}

export interface IdentityRow {
  provider: string;
  subject: string;
  user_id: string;
}

export const getUser = (db: Db, id: string) =>
  first<UserRow>(db, 'SELECT * FROM users WHERE id = ?', [id]);

/** The account page needs a maintenance link after editing is turned off, never field contents. */
export const getSessionUser = (db: Db, id: string) =>
  first<Pick<UserRow, 'id' | 'name' | 'primary_email'> & { has_profile: number }>(
    db,
    `SELECT u.id,u.name,u.primary_email,
       EXISTS(SELECT 1 FROM people p WHERE p.user_id=u.id AND p.profile_revision>0) AS has_profile
     FROM users u WHERE u.id=?`,
    [id],
  );

export const findUserByEmail = (db: Db, email: string) =>
  first<UserRow>(
    db,
    'SELECT u.* FROM user_emails e JOIN users u ON u.id = e.user_id WHERE e.email = ?',
    [normalizeEmail(email)],
  );

export const findUserByPrimaryEmail = (db: Db, email: string) =>
  first<UserRow>(db, 'SELECT * FROM users WHERE lower(primary_email) = ?', [normalizeEmail(email)]);

/**
 * Stands in for a primary email nobody has proven (an account an identity provider created). It
 * sits on the reserved .invalid TLD, so it never receives mail and is never a real address.
 */
export const unverifiedPrimaryEmail = (userId: string) => `${userId}${UNVERIFIED_EMAIL_SUFFIX}`;

/** The account signs in through an identity provider (anything but the break-glass token). */
const hasExternalIdentity = async (db: Db, userId: string) =>
  (await first(db, "SELECT 1 FROM auth_identities WHERE user_id = ? AND provider <> 'breakglass'", [
    userId,
  ])) !== null;

const hasMembership = async (db: Db, userId: string) =>
  (await first(db, 'SELECT 1 FROM org_memberships WHERE user_id = ? AND revoked_at IS NULL', [
    userId,
  ])) !== null;

/**
 * The account that owns `email`: a verified address, or a primary email on an account with no
 * external identity. A primary email on an account that has one is a claim, not ownership (it may
 * come from an identity provider that never proved it), so it never matches here.
 */
export async function findUserByProvenEmail(
  db: Db,
  email: string,
  options: { primaryOnly?: boolean } = {},
): Promise<UserRow | null> {
  // `primaryOnly`: a Polaris ID subject links only by the address the account signed up with. An
  // address added later through /me was proven to that account's own session, which may be an email
  // link, so it never names the owner of a console account to a new Polaris ID subject.
  let byPrimary = await findUserByPrimaryEmail(db, email);
  // A member's primary that an email session moved is not the address they signed up with.
  if (
    options.primaryOnly &&
    byPrimary?.primary_set_amr === 'magic_link' &&
    (await hasMembership(db, byPrimary.id))
  )
    byPrimary = null;
  const verified = await findUserByEmail(db, normalizeEmail(email));
  if (verified && (!options.primaryOnly || verified.id === byPrimary?.id)) return verified;
  return byPrimary && !(await hasExternalIdentity(db, byPrimary.id)) ? byPrimary : null;
}

/** A provider identity of the account whose email claim is this address. */
export async function identityClaims(db: Db, userId: string, email: string): Promise<boolean> {
  return (
    (await first(
      db,
      "SELECT 1 FROM auth_identities WHERE user_id = ? AND provider <> 'breakglass' AND email_claim = ?",
      [userId, email],
    )) !== null
  );
}

/**
 * Frees the address from an account that holds it unproven. One conditional statement: it only
 * acts while the account still has the address as primary, has a provider identity and no verified
 * row for it, so concurrent proofs release once. True when this call released it.
 */
export async function releaseUnprovenPrimary(
  db: Db,
  holderId: string,
  email: string,
): Promise<boolean> {
  const { changes } = await run(
    db,
    `UPDATE users SET primary_email = ? WHERE id = ? AND lower(primary_email) = ?
       AND EXISTS (SELECT 1 FROM auth_identities a WHERE a.user_id = users.id AND a.provider <> 'breakglass')
       AND NOT EXISTS (SELECT 1 FROM user_emails e WHERE e.email = ?)`,
    [unverifiedPrimaryEmail(holderId), holderId, normalizeEmail(email), normalizeEmail(email)],
  );
  return changes > 0;
}

/** An account with a placeholder primary email takes the first address it proves. */
export async function adoptPrimaryEmail(
  db: Db,
  userId: string,
  email: string,
  amr: 'oidc' | 'magic_link',
): Promise<void> {
  // Same rule as moving the primary through /me: an email session never moves a member's.
  await run(
    db,
    `UPDATE users SET primary_email = ?, primary_set_amr = ? WHERE id = ? AND primary_email = ?
       AND NOT EXISTS (SELECT 1 FROM users WHERE lower(primary_email) = ?)
       AND (? = 'oidc' OR NOT EXISTS (SELECT 1 FROM org_memberships m WHERE m.user_id = users.id AND m.revoked_at IS NULL))`,
    [email, amr, userId, unverifiedPrimaryEmail(userId), normalizeEmail(email), amr],
  );
}

/** No-op when the primary email is already taken; callers re-select. */
export function insertUserStmt(
  db: Db,
  user: { id: string; name: string | null; email: string; now: number },
) {
  return stmt(
    db,
    'INSERT OR IGNORE INTO users (id, name, primary_email, created_at) VALUES (?, ?, ?, ?)',
    [user.id, user.name, user.email, user.now],
  );
}

export type EmailVia = 'magic_link' | 'oidc' | 'admin';

/** Adds the email unless any user already has it. Returns the owning user id. */
export async function addUserEmail(
  db: Db,
  email: string,
  userId: string,
  via: EmailVia,
  now: number,
): Promise<{ ownerId: string; added: boolean }> {
  const { changes } = await run(
    db,
    'INSERT OR IGNORE INTO user_emails (email, user_id, verified_via, verified_at) VALUES (?, ?, ?, ?)',
    [email, userId, via, now],
  );
  const owner = await first<{ user_id: string }>(
    db,
    'SELECT user_id FROM user_emails WHERE email = ?',
    [email],
  );
  return { ownerId: owner?.user_id ?? userId, added: changes > 0 };
}

export const findIdentity = (db: Db, provider: string, subject: string) =>
  first<IdentityRow>(
    db,
    'SELECT provider, subject, user_id FROM auth_identities WHERE provider = ? AND subject = ?',
    [provider, subject],
  );

interface NewIdentityRow {
  provider: string;
  subject: string;
  userId: string;
  emailClaim: string | null;
  emailVerified: boolean;
  groups: string[];
  now: number;
}

/** `onlyIfNone`: link only while the account has no identity (one statement, race-safe). */
export function insertIdentityStmt(db: Db, row: NewIdentityRow, onlyIfNone = false) {
  return stmt(
    db,
    `INSERT OR IGNORE INTO auth_identities
       (provider, subject, user_id, email_claim, email_verified, groups, created_at, last_used_at)
     SELECT ?, ?, ?, ?, ?, ?, ?, ?
     WHERE ? = 0 OR NOT EXISTS (SELECT 1 FROM auth_identities WHERE user_id = ?)`,
    [
      row.provider,
      row.subject,
      row.userId,
      row.emailClaim,
      row.emailVerified,
      JSON.stringify(row.groups),
      row.now,
      row.now,
      onlyIfNone ? 1 : 0,
      row.userId,
    ],
  );
}

export const IDENTITY_LINKED_SQL =
  'changes() = 1 AND EXISTS (SELECT 1 FROM auth_identities WHERE provider = ? AND subject = ? AND user_id = ?)';

/** True when the identity was linked now; false when the subject was already linked. */
export async function insertIdentity(db: Db, row: NewIdentityRow, onlyIfNone = false) {
  const { meta } = await insertIdentityStmt(db, row, onlyIfNone).run();
  return (meta.changes ?? 0) > 0;
}

export async function updateIdentity(
  db: Db,
  row: {
    provider: string;
    subject: string;
    emailClaim: string | null;
    emailVerified: boolean;
    groups: string[];
    now: number;
  },
): Promise<void> {
  await run(
    db,
    `UPDATE auth_identities SET email_claim = ?, email_verified = ?, groups = ?, last_used_at = ?
     WHERE provider = ? AND subject = ?`,
    [
      row.emailClaim,
      row.emailVerified,
      JSON.stringify(row.groups),
      row.now,
      row.provider,
      row.subject,
    ],
  );
}

/** A person whose platform admin grant was revoked and who holds no live grant: sign-in must not bring admin back. A group member PassBook never granted (seeded, added in Polaris ID) has no grant row and keeps it. */
const REMOVAL_OWED = `EXISTS (SELECT 1 FROM platform_role_grants o WHERE o.user_id = ? AND o.role = 'platform_admin'
    AND o.revoked_at IS NOT NULL)
  AND NOT EXISTS (SELECT 1 FROM platform_role_grants l WHERE l.user_id = ? AND l.role = 'platform_admin' AND l.revoked_at IS NULL)`;

export async function adminRemovalOwed(db: Db, userId: string): Promise<boolean> {
  return (await first(db, `SELECT 1 WHERE ${REMOVAL_OWED}`, [userId, userId])) !== null;
}

/** Records the roles of a sign-in; while an admin removal is owed the stored roles keep no admin, even if one commits mid-sign-in. */
export async function recordLogin(
  db: Db,
  userId: string,
  roles: string[],
  name: string | null,
  now: number,
  pinned = false,
): Promise<void> {
  const stored = JSON.stringify(roles);
  if (pinned) {
    await run(
      db,
      'UPDATE users SET last_login_at = ?, name = COALESCE(name, ?), last_roles = ? WHERE id = ?',
      [now, name, stored, userId],
    );
    return;
  }
  await run(
    db,
    `UPDATE users SET last_login_at = ?, name = COALESCE(name, ?),
       last_roles = CASE WHEN ${REMOVAL_OWED} THEN ? ELSE ? END WHERE id = ?`,
    [now, name, userId, userId, JSON.stringify(roles.filter((r) => r !== 'admin')), stored, userId],
  );
}

export const emailsOf = (db: Db, userId: string) =>
  all<{ email: string; verified_via: EmailVia; verified_at: number }>(
    db,
    'SELECT email, verified_via, verified_at FROM user_emails WHERE user_id = ? ORDER BY verified_at, email',
    [userId],
  );

const DAY = 24 * 60 * 60 * 1000;

/** Daily retention. Returns rows removed per table. */
export async function purgeExpired(db: Db, now: number): Promise<Record<string, number>> {
  const del = (table: string, where: string, ...params: number[]) =>
    deleteInBatches(db, table, where, params);
  return {
    magicLinks: await del('magic_links', 'expires_at < ?', now - DAY),
    oidcFlows: await del('oidc_flows', 'expires_at < ?', now),
    nativeFlows: await del('auth_native_flows', 'expires_at < ? OR code_expires_at < ?', now, now),
    sessions: await del(
      'sessions',
      'expires_at < ? OR idle_expires_at < ? OR (revoked_at IS NOT NULL AND revoked_at < ?)',
      now - DAY,
      now - DAY,
      now - 7 * DAY,
    ),
    counters: await pruneCounters(db, now - 2 * DAY),
  };
}
