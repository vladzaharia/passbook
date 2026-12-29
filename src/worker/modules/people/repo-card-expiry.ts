import { jobGrant } from '../../platform/authority.ts';
import { lte } from '../../platform/authority-expr.ts';
import { all } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';

export async function expireCardDetails(ctx: ServiceContext) {
  const now = ctx.clock.now();
  const expired = await all<{ orgId: string; passId: string; id: string }>(
    ctx.env.DB,
    `SELECT org_id AS orgId,pass_id AS passId,id FROM profile_card_details
    WHERE mode='test' AND ended_at IS NULL AND expires_at<=? ORDER BY expires_at LIMIT 50`,
    [now],
  );
  for (const row of expired) {
    const g = jobGrant(ctx, {
      purpose: 'org_mode.job.profile.card_expiry',
      job: 'profile.card_expiry',
      orgId: row.orgId,
      mode: 'test',
      target: row.passId,
      tables: ['profile_card_details'],
    });
    g.update('profile_card_details', {
      where: { id: row.id, pass_id: row.passId, ended_at: null, expires_at: lte(now) },
      set: { ended_at: now, kek_version: null, iv: null, wrapped_dek: null, ciphertext: null },
    });
    await g.commit();
  }
}
