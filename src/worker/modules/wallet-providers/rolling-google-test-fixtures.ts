import { loadKekRing } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { prepareRollingSeed } from '../passes/rolling-keys.ts';

/** Seeds a `pass_rolling` row for a pass of the scan kit; returns the pass ref `googleRollingKey` takes. */
export async function seedRolling(
  kit: { env: { DB: D1Database }; ctx: ServiceContext },
  passId: string,
  intervalS = 600,
) {
  const pass = await first<{ org_id: string; mode: 'live' | 'test' }>(
    kit.env.DB,
    'SELECT org_id, mode FROM passes WHERE id = ?',
    [passId],
  );
  const ring = await loadKekRing(kit.env as never);
  const plan = await prepareRollingSeed(kit.ctx, ring, pass?.org_id as string, passId);
  await run(
    kit.env.DB,
    `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
     SELECT ?, org_id, mode, ?, ?, ?, ?, ?, ?, ?, 1 FROM passes WHERE id = ?`,
    [
      passId,
      plan.envelope.kekVersion,
      plan.envelope.iv,
      plan.envelope.wrappedDek,
      plan.envelope.ciphertext,
      plan.keyVersion,
      plan.handleRef,
      intervalS,
      passId,
    ],
  );
  return { id: passId, orgId: pass?.org_id as string, mode: pass?.mode as 'live' | 'test' };
}
