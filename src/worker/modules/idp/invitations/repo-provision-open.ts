import type { SqlValue } from '../../../platform/db.ts';
import { platformCreatorLive } from '../repo-key-creator.ts';

// The pieces of the platform accept that only read: its input shapes, the open check and the batch's own refusals.

/** Nothing paired; an existing org through its paired org invitation; or a new org made here, its slug chosen. */
export type AcceptOrg = { membershipId: string | null; staff: StaffLink | null } & (
  | {
      mode: 'existing';
      orgId: string;
      /** Null for a staff-only org: no paired org invitation and no membership (`membershipId` is null too). */
      invitationId: string | null;
    }
  | {
      mode: 'new';
      orgId: string;
      slug: string;
      name: string;
      preset: string;
      invitationId: string;
      tokenHash: string;
      /** 0 for the asked slug, else the `-N` it took. */
      suffix: number;
    }
);

/** The scan staff row an org's accept also writes for the person: no PIN is usable until they set one. */
export interface StaffLink {
  id: string;
  name: string;
  /** An unusable value, never a PIN's hash. */
  pinHash: string;
}

export interface PlatformAccept {
  id: string;
  subject: string;
  /** The PassBook user, when the person signed in; null for the mailbox-only paths. */
  userId: string | null;
  email: string;
  groups: readonly string[];
  developer: boolean;
  support: boolean;
  personal: boolean;
  /** Also the Platform Admin grant, which selects every role (the Polaris ID group is added after the batch). */
  platformAdmin: boolean;
  /** The first org is the one `accepted_org_id` records. */
  orgs: readonly AcceptOrg[];
  /** Who the platform grants are by: the inviter, or the acceptor when no user invited. */
  grantedBy: string;
  memberIds: readonly string[];
  grantId: string;
  supportGrantId: string;
  personalGrantId: string;
  adminGrantId: string;
  now: number;
}

/** The batch's own refusals: the closing check, or a second membership for one invitation (a trigger). */
export const landedNot = (error: unknown) =>
  error instanceof Error &&
  /malformed JSON|UNIQUE constraint failed: org_memberships\.invitation_id/i.test(
    `${error.message} ${String(error.cause)}`,
  );

/** A slug another org took between the choice and the batch: the caller picks the next one. */
export const slugRaced = (error: unknown) =>
  error instanceof Error &&
  /UNIQUE constraint failed: orgs\.slug/i.test(`${error.message} ${String(error.cause)}`);

/** The invitation `p` is still open, its creator still holds what it held, and the org can still be joined. */
export function openSql(a: PlatformAccept) {
  // A demoted, disabled or drifted creator's invitations grant nothing; nor does a dead key's.
  const live = platformCreatorLive('p', a.now);
  const sql = [
    'p.id = ? AND p.accepted_at IS NULL AND p.revoked_at IS NULL AND p.claim_until > ?',
    live.sql,
  ];
  const params: SqlValue[] = [a.id, a.now, ...live.params];
  if (a.userId) {
    sql.push(`EXISTS (SELECT 1 FROM users u JOIN user_emails e ON e.user_id = u.id
      WHERE u.id = ? AND u.status = 'active' AND e.email = p.email)`);
    params.push(a.userId);
  }
  for (const org of a.orgs) {
    if (org.mode !== 'existing' || org.invitationId === null) continue;
    sql.push(`EXISTS (SELECT 1 FROM org_invitations i JOIN orgs o ON o.id = i.org_id
      WHERE (i.id = p.org_invitation_id
          OR EXISTS (SELECT 1 FROM json_each(p.more_orgs) j WHERE json_extract(j.value, '$.invitationId') = i.id))
        AND i.id = ? AND i.revoked_at IS NULL AND i.accepted_at IS NULL
        AND i.expires_at > ? AND o.status = 'active' AND o.personal_user_id IS NULL
        AND NOT EXISTS (SELECT 1 FROM org_memberships x WHERE x.org_id = o.id AND x.user_id = ? AND x.revoked_at IS NULL))`);
    params.push(org.invitationId, a.now, a.userId ?? '');
  }
  return {
    sql: `EXISTS (SELECT 1 FROM platform_invitations p WHERE ${sql.join(' AND ')})`,
    params,
  };
}
