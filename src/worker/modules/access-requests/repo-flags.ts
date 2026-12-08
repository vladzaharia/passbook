import { all, first } from '../../platform/db.ts';

export const userIdByEmail = async (db: D1Database, email: string) =>
  (
    await first<{ id: string }>(
      db,
      `SELECT u.id FROM user_emails e JOIN users u ON u.id = e.user_id WHERE e.email = ? AND u.status = 'active' LIMIT 1`,
      [email],
    )
  )?.id ?? null;

export interface OrgHit {
  id: string;
  name: string;
  slug: string;
}

/** Live standard orgs with an active admin member whose email is at `domain`. */
export const orgsByMemberDomain = (db: D1Database, domain: string, limit: number) =>
  all<OrgHit>(
    db,
    `SELECT DISTINCT o.id, o.name, o.slug
     FROM org_memberships m JOIN orgs o ON o.id = m.org_id JOIN users u ON u.id = m.user_id
     WHERE o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard'
       AND m.revoked_at IS NULL AND EXISTS (SELECT 1 FROM json_each(m.roles) r WHERE r.value = 'org_admin')
       AND u.status = 'active' AND u.primary_email LIKE '%@%'
       AND lower(substr(u.primary_email, instr(u.primary_email, '@') + 1)) = ?
     ORDER BY o.id LIMIT ?`,
    [domain, limit],
  );

export interface WebsiteHit extends OrgHit {
  website: string;
}

/** Live standard orgs whose `org.website` setting mentions `domain`; the caller checks the host. */
export const orgsByWebsiteText = (db: D1Database, domain: string, limit: number) =>
  all<WebsiteHit>(
    db,
    `SELECT o.id, o.name, o.slug, json_extract(s.value, '$') AS website
     FROM settings s JOIN orgs o ON o.id = substr(s.scope, 5)
     WHERE s.key = 'org.website' AND s.scope GLOB 'org:*' AND json_type(s.value) = 'text'
       AND o.status = 'active' AND o.personal_user_id IS NULL AND o.kind = 'standard'
       AND instr(lower(json_extract(s.value, '$')), ?) > 0
     ORDER BY o.id LIMIT ?`,
    [domain, limit],
  );
