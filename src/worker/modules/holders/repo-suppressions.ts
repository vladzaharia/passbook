import { keyedDigest } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { canonicalMailbox } from '../delivery/recipient-key.ts';

const LABEL = 'holder-suppression.v1';

/** The stored name of a mailbox; the address itself never sits in the table. */
export const suppressionDigest = (env: object, email: string): Promise<string> =>
  keyedDigest(env, LABEL, canonicalMailbox(email));

/** Idempotent: an erased holder stays out of sync and import runs. */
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
    [orgId, await suppressionDigest(ctx.env, email), requestId, ctx.clock.now()],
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
    [orgId, await suppressionDigest(env, email)],
  );
  return row !== null;
}
