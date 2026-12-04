import type { ServiceContext } from '../../platform/service-context.ts';
import { sealDevicePassPush } from './device-pass-push-seal.ts';
import { legacyDevicePassRows, sealLegacyDevicePassRow } from './repo-device-pass-seal.ts';

const BATCH = 100;
const MAX_BATCHES = 5;

/**
 * Seals phone push tokens stored plain before the seal existed. Bounded per run; the 5-minute sweep
 * finishes a large backlog over several runs. A row whose token changed meanwhile is sealed by the
 * re-register that changed it.
 */
export async function sealLegacyDevicePassPush(
  ctx: ServiceContext,
  maxBatches = MAX_BATCHES,
): Promise<number> {
  let sealed = 0;
  for (let i = 0; i < maxBatches; i++) {
    const rows = await legacyDevicePassRows(ctx.env.DB, BATCH);
    for (const row of rows) {
      const seal = await sealDevicePassPush(ctx.env, row.devicePassId, row.deviceId, row.pushToken);
      if (await sealLegacyDevicePassRow(ctx.env.DB, row, seal)) sealed++;
    }
    if (rows.length < BATCH) break;
  }
  return sealed;
}
