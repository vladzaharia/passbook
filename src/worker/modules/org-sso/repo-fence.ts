import { first } from '../../platform/db.ts';

/** `null` when the org is not enforced; else whether this user is exempt in it. */
export async function enforcedExempt(
  db: D1Database,
  orgId: string,
  userId: string,
): Promise<{ exempt: boolean } | null> {
  const row = await first<{ exempt: number }>(
    db,
    `SELECT EXISTS (SELECT 1 FROM org_sso_exemptions x WHERE x.org_id = c.org_id AND x.user_id = ?) AS exempt
     FROM org_sso_configs c WHERE c.org_id = ? AND c.state = 'enforced'`,
    [userId, orgId],
  );
  return row ? { exempt: row.exempt === 1 } : null;
}
