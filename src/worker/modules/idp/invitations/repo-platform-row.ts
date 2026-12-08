import type { OrgRole } from '../../../../shared/contracts/org-membership.ts';
import { platformCreatorLive } from '../repo-key-creator.ts';

// The platform invitation row as the reads select it, and its mappers; the statements are in repo-platform.ts.

export interface PlatformRow {
  id: string;
  email: string;
  token_hash: string;
  /** A JSON array of group keys. */
  groups: string;
  developer: number;
  personal: number;
  platform_admin: number;
  name: string | null;
  support: number;
  /** Existing org: the paired org invitation, its org and roles (a JSON array), and the org's name. */
  org_invitation_id: string | null;
  org_invitation_org: string | null;
  org_invitation_roles: string | null;
  /** New org: a JSON `{name, slug, preset}`, made at accept. */
  new_org: string | null;
  /** 1 when the first org also links the person as scan staff. */
  org_staff: number;
  /** A JSON array of the other orgs, see `MoreOrg`; null for one org or none. */
  more_orgs: string | null;
  /** The org the accept joined or made. */
  accepted_org_id: string | null;
  org_name: string | null;
  created_by_user: string | null;
  created_by_key: string | null;
  created_at: number;
  expires_at: number;
  claim_until: number;
  revoked_at: number | null;
  accepted_at: number | null;
  accepted_subject: string | null;
  /** 1 when the creating key is no longer live, or its creating person no longer an active platform admin: it ended. */
  creator_dead: number;
  /** 1 when every paired org invitation (the first org's and the others') was revoked, replaced by a resend, or expired: it ended (`state` is revoked); expiring together with the claim window is not ending. While one stays open it is 0, and an accept that needs a withdrawn one fails. */
  org_ended: number;
  /** The person's name, or the key's. */
  creator_name: string | null;
  access_request_id: string | null;
}

/** The columns, and whether the creator still stands and the paired org invitation is still open at `now`. */
export function columns(now: number) {
  const live = platformCreatorLive('platform_invitations', now);
  return {
    sql: `id, email, token_hash, groups, developer, personal, platform_admin, name, support, org_invitation_id, new_org, org_staff, more_orgs, accepted_org_id,
  created_by_user, created_by_key, created_at, expires_at, claim_until, revoked_at, accepted_at, accepted_subject, access_request_id,
  (SELECT org_id FROM org_invitations WHERE id = platform_invitations.org_invitation_id) AS org_invitation_org,
  (SELECT roles FROM org_invitations WHERE id = platform_invitations.org_invitation_id) AS org_invitation_roles,
  (SELECT o.name FROM orgs o WHERE o.id = COALESCE(platform_invitations.accepted_org_id,
    (SELECT org_id FROM org_invitations WHERE id = platform_invitations.org_invitation_id))) AS org_name,
  CASE WHEN ${live.sql} THEN 0 ELSE 1 END AS creator_dead,
  CASE WHEN (org_invitation_id IS NOT NULL OR EXISTS (SELECT 1 FROM json_each(platform_invitations.more_orgs) j
      WHERE json_extract(j.value, '$.invitationId') IS NOT NULL))
    AND NOT EXISTS (SELECT 1 FROM org_invitations i
      WHERE (i.id = platform_invitations.org_invitation_id
          OR i.id IN (SELECT json_extract(j.value, '$.invitationId') FROM json_each(platform_invitations.more_orgs) j))
        AND i.revoked_at IS NULL AND i.accepted_at IS NULL
        AND (i.expires_at > ? OR i.expires_at >= platform_invitations.claim_until)) THEN 1 ELSE 0 END AS org_ended,
  COALESCE((SELECT name FROM api_keys WHERE id = platform_invitations.created_by_key),
    (SELECT name FROM users WHERE id = platform_invitations.created_by_user)) AS creator_name`,
    params: [...live.params, now],
  };
}

export interface NewOrgSpec {
  name: string;
  slug: string;
  preset: string;
}

/** An org past the first, as stored in `more_orgs`. */
export type MoreOrg =
  | {
      mode: 'existing';
      /** Null for a staff-only org: no paired org invitation, no membership. */
      invitationId: string | null;
      orgId: string;
      name: string;
      roles: OrgRole[];
      staff: boolean;
    }
  | ({ mode: 'new'; staff: boolean } & NewOrgSpec);

export interface OrgView {
  mode: 'existing' | 'new';
  id: string | null;
  name: string;
  roles: OrgRole[];
  staff: boolean;
}

export const moreOrgsOf = (row: PlatformRow): MoreOrg[] =>
  row.more_orgs ? (JSON.parse(row.more_orgs) as MoreOrg[]) : [];

/** The org held by the row's own columns (a console or new org), null when every org is staff-only. */
function headOrg(row: PlatformRow): OrgView | null {
  if (row.org_invitation_id !== null)
    return {
      mode: 'existing',
      id: row.org_invitation_org,
      name: row.org_name ?? '',
      roles: JSON.parse(row.org_invitation_roles ?? '[]') as OrgRole[],
      staff: row.org_staff === 1,
    };
  if (row.new_org === null) return null;
  const spec = JSON.parse(row.new_org) as NewOrgSpec;
  return {
    mode: 'new',
    id: row.accepted_org_id,
    name: row.org_name ?? spec.name,
    roles: ['org_admin'],
    staff: row.org_staff === 1,
  };
}

/** Every org a row brings: the head org first when there is one, then the others in order. */
export function platformOrgs(row: PlatformRow): OrgView[] {
  const first = headOrg(row);
  return [
    ...(first ? [first] : []),
    ...moreOrgsOf(row).map(
      (o): OrgView =>
        o.mode === 'existing'
          ? { mode: 'existing', id: o.orgId, name: o.name, roles: o.roles, staff: o.staff }
          : { mode: 'new', id: null, name: o.name, roles: ['org_admin'], staff: o.staff },
    ),
  ];
}

/** The first org a row brings, for the API: null without one; a new org's id is null until accepted. */
export const platformOrg = (row: PlatformRow): OrgView | null => platformOrgs(row)[0] ?? null;

/** True when the row grants a console membership somewhere: a new org, or an existing one with roles. */
export const rowHasConsole = (row: PlatformRow): boolean =>
  row.org_invitation_id !== null ||
  row.new_org !== null ||
  moreOrgsOf(row).some((o) => o.mode === 'new' || o.roles.length > 0);

/** True when the row links staff in some org. */
export const rowHasStaff = (row: PlatformRow): boolean =>
  row.org_staff === 1 || moreOrgsOf(row).some((o) => o.staff);
