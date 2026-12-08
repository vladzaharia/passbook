import { all, first } from '../../platform/db.ts';

const MAX_DEPTH = 50;

/** The key and every earlier key it was rotated from, within one org. */
const LINEAGE = `WITH RECURSIVE lineage(id, depth) AS (
  SELECT id, 0 FROM api_keys WHERE id = ? AND org_id = ?
  UNION ALL
  SELECT k.id, l.depth + 1 FROM api_keys k JOIN lineage l ON k.id = (SELECT rotated_from FROM api_keys WHERE id = l.id)
  WHERE k.org_id = ? AND l.depth < ${MAX_DEPTH}
)`;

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
    `${LINEAGE}
     SELECT
       (SELECT count(*) FROM org_memberships m
         WHERE m.granted_by_key IN (SELECT id FROM lineage) AND m.org_id = ? AND m.revoked_at IS NULL) AS members,
       (SELECT count(*) FROM org_invitations i
         WHERE i.created_by_key IN (SELECT id FROM lineage) AND i.org_id = ? AND i.revoked_at IS NULL
           AND i.accepted_at IS NULL AND i.expires_at > ?) AS invitations`,
    [keyId, orgId, orgId, orgId, orgId, now],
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
      `${LINEAGE} SELECT id FROM org_memberships WHERE granted_by_key IN (SELECT id FROM lineage) AND org_id = ? AND revoked_at IS NULL ORDER BY id`,
      [keyId, orgId, orgId, orgId],
    ),
    all<{ id: string }>(
      db,
      `${LINEAGE} SELECT id FROM org_invitations WHERE created_by_key IN (SELECT id FROM lineage) AND org_id = ? AND revoked_at IS NULL
         AND accepted_at IS NULL AND expires_at > ? ORDER BY id`,
      [keyId, orgId, orgId, orgId, now],
    ),
  ]);
  return { memberships: memberships.map((r) => r.id), invitations: invitations.map((r) => r.id) };
}
