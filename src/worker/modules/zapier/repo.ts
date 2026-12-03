import { first } from '../../platform/db.ts';

/** The live Zapier connection a key is bound to, in the key's own org. A deleted connection takes its binding along. */
export async function boundConnection(
  db: D1Database,
  keyId: string,
  orgId: string,
): Promise<{ connectionId: string; orgName: string } | null> {
  const row = await first<{ connection_id: string; org_name: string }>(
    db,
    `SELECT b.connection_id, o.name AS org_name
     FROM api_key_connections b
     JOIN connections c ON c.id = b.connection_id AND c.org_id = ? AND c.connector_type = 'zapier'
     JOIN orgs o ON o.id = c.org_id
     WHERE b.key_id = ?`,
    [orgId, keyId],
  );
  return row ? { connectionId: row.connection_id, orgName: row.org_name } : null;
}
