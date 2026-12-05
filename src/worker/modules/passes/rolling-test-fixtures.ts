import { loadKekRing } from '../../platform/crypto.ts';
import { run } from '../../platform/db.ts';
import type { Kit } from './pass-test-fixtures.ts';
import type { Pass } from './repo.ts';
import { prepareRollingSeed } from './rolling-keys.ts';

/** Makes the pass roll on the Apple channel the way the enable path leaves it: a sealed seed and a due schedule row. */
export async function startRolling(kit: Kit, pass: Pass, intervalS = 1800): Promise<void> {
  const plan = await prepareRollingSeed(kit.ctx, await loadKekRing(kit.env), pass.orgId, pass.id);
  await run(
    kit.env.DB,
    `INSERT INTO pass_rolling (pass_id, org_id, mode, kek_version, iv, wrapped_dek, ciphertext, key_version, handle_ref, interval_s, created_at)
     SELECT id, org_id, mode, ?, ?, ?, ?, ?, ?, ?, 1 FROM passes WHERE id = ?`,
    [
      plan.envelope.kekVersion,
      plan.envelope.iv,
      plan.envelope.wrappedDek,
      plan.envelope.ciphertext,
      plan.keyVersion,
      plan.handleRef,
      intervalS,
      pass.id,
    ],
  );
  await run(
    kit.env.DB,
    "INSERT INTO pass_rolling_state (pass_id, channel, next_push_at, last_step) VALUES (?, 'A', 0, -1)",
    [pass.id],
  );
}
