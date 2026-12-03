import { keyedDigest } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { canonicalMailbox } from '../delivery/recipient-key.ts';

const LABEL = 'holder-suppression.v1';

/** The stored name of a mailbox in one org; the address itself never sits in the table, and two orgs never share a name. */
export const suppressionDigest = (env: object, orgId: string, email: string): Promise<string> =>
  keyedDigest(env, LABEL, `${orgId}|${canonicalMailbox(email)}`);

/**
 * Idempotent. An erased holder stays out of automated issuance (connection sync and import). It does not
 * block a person who is added on purpose: only a tenant manual or API create lifts it (`liftHolderSuppression`).
 */
export async function suppressHolder(
  ctx: ServiceContext,
  orgId: string,
  email: string | null,
  requestId: string | null,
): Promise<void> {
  if (!email?.trim()) return;
  await run(
    ctx.env.DB,
    `INSERT OR IGNORE INTO holder_suppressions (org_id, email_digest, request_id, created_at)
     VALUES (?, ?, ?, ?)`,
    [orgId, await suppressionDigest(ctx.env, orgId, email), requestId, ctx.clock.now()],
  );
}

export async function isHolderSuppressed(
  env: { DB: D1Database },
  orgId: string,
  email: string | null,
): Promise<boolean> {
  if (!email?.trim()) return false;
  const any = await first<{ n: number }>(
    env.DB,
    'SELECT 1 AS n FROM holder_suppressions WHERE org_id = ? LIMIT 1',
    [orgId],
  );
  if (!any) return false;
  const row = await first<{ n: number }>(
    env.DB,
    'SELECT 1 AS n FROM holder_suppressions WHERE org_id = ? AND email_digest = ?',
    [orgId, await suppressionDigest(env, orgId, email)],
  );
  return row !== null;
}

/** The person is being added on purpose: automated issuance may follow again. */
export async function liftHolderSuppression(
  ctx: ServiceContext,
  orgId: string,
  email: string | null,
): Promise<void> {
  if (!email?.trim()) return;
  await run(ctx.env.DB, 'DELETE FROM holder_suppressions WHERE org_id = ? AND email_digest = ?', [
    orgId,
    await suppressionDigest(ctx.env, orgId, email),
  ]);
}
