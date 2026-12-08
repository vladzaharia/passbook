import { all, first } from '../../platform/db.ts';

/** Active members added through the key and pending invitations it created, in the key's own org. */
export async function grantCounts(
  db: D1Database,
  keyId: string,
  orgId: string | null,
  now: number,
): Promise<{ members: number; invitations: number }> {
  if (orgId === null) return { members: 0, invitations: 0 };
  const row = await first<{ members: number; invitations: number }>(
    db,
    `SELECT
       (SELECT count(*) FROM org_memberships m
         WHERE m.granted_by_key = ? AND m.org_id = ? AND m.revoked_at IS NULL) AS members,
       (SELECT count(*) FROM org_invitations i
         WHERE i.created_by_key = ? AND i.org_id = ? AND i.revoked_at IS NULL
           AND i.accepted_at IS NULL AND i.expires_at > ?) AS invitations`,
    [keyId, orgId, keyId, orgId, now],
  );
  return row ?? { members: 0, invitations: 0 };
}

export async function grantIds(
  db: D1Database,
  keyId: string,
  orgId: string,
  now: number,
): Promise<{ memberships: string[]; invitations: string[] }> {
  const [memberships, invitations] = await Promise.all([
    all<{ id: string }>(
      db,
      `SELECT id FROM org_memberships WHERE granted_by_key = ? AND org_id = ? AND revoked_at IS NULL ORDER BY id`,
      [keyId, orgId],
    ),
    all<{ id: string }>(
      db,
      `SELECT id FROM org_invitations WHERE created_by_key = ? AND org_id = ? AND revoked_at IS NULL
         AND accepted_at IS NULL AND expires_at > ? ORDER BY id`,
      [keyId, orgId, now],
    ),
  ]);
  return { memberships: memberships.map((r) => r.id), invitations: invitations.map((r) => r.id) };
}
