import { all, first, run } from '../../platform/db.ts';
import { keyHoldsScope, keyLive } from '../../platform/repo-api-key-sql.ts';
import type { WalletMode, WalletProvider } from './instance-types.ts';

export interface ReissueScope {
  orgId: string;
  mode: WalletMode;
  provider: WalletProvider;
  templateId?: string | undefined;
}

/**
 * The provider copies a reissue reaches: active, not retiring, past the placeholder stage (Q4: objects are
 * created on the first tap, so a pass nobody tapped has nothing to update).
 */
function matching(s: ReissueScope): { from: string; params: string[] } {
  return {
    from: `wallet_provider_instances i
      ${s.templateId === undefined ? '' : 'JOIN passes p ON p.id = i.pass_id AND p.template_id = ?'}
      WHERE i.org_id = ? AND i.mode = ? AND i.provider = ? AND i.lifecycle = 'active'
        AND i.retirement_requested_at IS NULL`,
    params: [...(s.templateId === undefined ? [] : [s.templateId]), s.orgId, s.mode, s.provider],
  };
}

export async function countReissueInstances(db: D1Database, s: ReissueScope): Promise<number> {
  const { from, params } = matching(s);
  const row = await first<{ n: number }>(db, `SELECT COUNT(*) AS n FROM ${from}`, params);
  return row?.n ?? 0;
}

/** One page of instance ids after `after`, in id order. */
export async function listReissueInstanceIds(
  db: D1Database,
  s: ReissueScope,
  after: string,
  limit: number,
): Promise<string[]> {
  const { from, params } = matching(s);
  const rows = await all<{ id: string }>(
    db,
    `SELECT i.id FROM ${from} AND i.id > ? ORDER BY i.id LIMIT ?`,
    [...params, after, limit],
  );
  return rows.map((r) => r.id);
}

/**
 * Claims the right to send one continuation of a reissue. False once it was sent: a redelivered message then
 * does its page again (every operation is deduped by key) but never forks a second chain.
 */
export async function claimReissueStep(
  db: D1Database,
  p: { reissueId: string; step: string; now: number },
): Promise<boolean> {
  await run(
    db,
    'INSERT INTO wallet_reissue_steps (reissue_id, after_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING',
    [p.reissueId, p.step, p.now],
  );
  const row = await first<{ sent_at: number | null }>(
    db,
    'SELECT sent_at FROM wallet_reissue_steps WHERE reissue_id = ? AND after_id = ?',
    [p.reissueId, p.step],
  );
  return row?.sent_at === null;
}

export async function markReissueStepSent(
  db: D1Database,
  p: { reissueId: string; step: string; now: number },
): Promise<void> {
  await run(
    db,
    'UPDATE wallet_reissue_steps SET sent_at = ? WHERE reissue_id = ? AND after_id = ?',
    [p.now, p.reissueId, p.step],
  );
}

export async function purgeReissueSteps(db: D1Database, before: number): Promise<void> {
  await run(db, 'DELETE FROM wallet_reissue_steps WHERE created_at < ?', [before]);
}

/** A live key with `passes:write` that belongs to this org or to none, in an org that is still active. */
export async function keyCanReissue(
  db: D1Database,
  keyId: string,
  orgId: string,
  now: number,
): Promise<boolean> {
  const live = keyLive('k', now);
  const held = keyHoldsScope('k', 'passes:write');
  return (
    (await first(
      db,
      `SELECT 1 AS ok FROM api_keys k JOIN orgs o ON o.id = ? AND o.status = 'active' WHERE k.id = ? AND (k.org_id IS NULL OR k.org_id = o.id) AND ${live.sql} AND ${held.sql} LIMIT 1`,
      [orgId, keyId, ...live.params, ...held.params],
    )) !== null
  );
}
