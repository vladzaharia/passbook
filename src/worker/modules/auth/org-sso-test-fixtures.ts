import { run } from '../../platform/db.ts';
import { sha256Hex } from '../../platform/ids.ts';

/**
 * A scoped org sign-on row, written as the issuing callback will write it: `createSession` refuses `org_sso` by
 * type, so a test that needs the row inserts it. Returns the cookie value that resolves to it.
 */
export async function insertScopedSession(
  db: D1Database,
  row: { userId: string; orgId: string; now: number },
): Promise<{ cookieValue: string; idHash: string }> {
  const cookieValue = `scoped-${crypto.randomUUID()}`;
  const idHash = await sha256Hex(cookieValue);
  await run(
    db,
    `INSERT INTO sessions (id_hash, user_id, amr, roles, csrf_secret, created_at, last_seen_at, idle_expires_at,
       expires_at, auth_time, client, scope_org_id)
     VALUES (?, ?, 'org_sso', '["user"]', ?, ?, ?, ?, ?, ?, 'web', ?)`,
    [
      idHash,
      row.userId,
      crypto.randomUUID(),
      row.now,
      row.now,
      row.now + 3_600_000,
      row.now + 12 * 3_600_000,
      row.now,
      row.orgId,
    ],
  );
  return { cookieValue, idHash };
}

/** A running sandbox operation started from the session `actorSession` (its id hash). */
export async function insertOperation(
  db: D1Database,
  row: { id: string; actorSession: string; userId: string; now: number },
): Promise<void> {
  await run(
    db,
    `INSERT INTO operations (id, kind, audience, steps, actor_type, actor_id, actor_session, created_at, updated_at)
     VALUES (?, 'sandbox.create', 'starter', '[]', 'user', ?, ?, ?, ?)`,
    [row.id, row.userId, row.actorSession, row.now, row.now],
  );
}
