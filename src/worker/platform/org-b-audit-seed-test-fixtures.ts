import { run } from './db.ts';
import type { AppEnv } from './env.ts';

/** Rows that give the twin of a row-addressed route a real org row, so its handler runs past the lookup. */
export interface TwinRows {
  devInvitationId: string;
  credentialId: string;
}

/** A pending developer invitation and a retired managed Google issuer of the org (a retire answers 409). */
export async function seedTwinRows(
  env: AppEnv,
  orgId: string,
  brandId: string,
  userId: string,
  now: number,
): Promise<TwinRows> {
  const devInvitationId = crypto.randomUUID();
  const credentialId = crypto.randomUUID();
  await run(
    env.DB,
    `INSERT INTO developer_invitations (id, org_id, email, token_hash, created_by_user, created_at, expires_at, claim_until)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      devInvitationId,
      orgId,
      `${devInvitationId}@x.test`,
      devInvitationId,
      userId,
      now,
      now + 3_600_000,
      now + 3_600_000,
    ],
  );
  await run(
    env.DB,
    `INSERT INTO wallet_credentials (id, scope, org_id, brand_id, mode, provider, provenance, identity_hash, identity_hint, retired_at, created_at, updated_at)
     VALUES (?, 'org', ?, ?, 'live', 'google', 'managed', ?, 'aaaa', ?, ?, ?)`,
    [credentialId, orgId, brandId, 'a'.repeat(64), now, now, now],
  );
  return { devInvitationId, credentialId };
}
