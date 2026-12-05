import { first } from '../../platform/db.ts';
import type { DiscoveredAccount } from './sign-in-providers/types.ts';

interface Row {
  user_id: string | null;
  status: 'active' | 'disabled' | null;
  groups: string | null;
  holder: number;
  granted: number;
}

function parseGroups(raw: string | null): string[] | null {
  if (raw === null) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((g): g is string => typeof g === 'string') : [];
  } catch {
    return [];
  }
}

/** One read for every address, known or not. A proven `user_emails` row owns the address. */
export async function findAccount(db: D1Database, email: string): Promise<DiscoveredAccount> {
  const row = await first<Row>(
    db,
    `SELECT u.id AS user_id, u.status AS status, a.groups AS groups,
       EXISTS (SELECT 1 FROM passes WHERE holder_email = ?1 AND deleted_at IS NULL) AS holder,
       EXISTS (SELECT 1 FROM platform_role_grants g WHERE g.user_id = u.id AND g.role = 'platform_admin' AND g.revoked_at IS NULL) AS granted
     FROM (SELECT 1) AS one
     LEFT JOIN user_emails e ON e.email = ?1
     LEFT JOIN users u ON u.id = e.user_id
     LEFT JOIN auth_identities a ON a.user_id = u.id AND a.provider = 'pocketid'
     ORDER BY (a.groups IS NOT NULL AND a.groups NOT IN ('[]', 'null', '')) DESC, a.created_at DESC, a.subject
     LIMIT 1`,
    [email],
  );
  return {
    email,
    userId: row?.user_id ?? null,
    status: row?.status ?? null,
    pocketidGroups: parseGroups(row?.groups ?? null),
    platformAdmin: (row?.granted ?? 0) === 1,
    holder: (row?.holder ?? 0) === 1,
  };
}
