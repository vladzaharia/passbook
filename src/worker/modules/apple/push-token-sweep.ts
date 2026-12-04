import type { ServiceContext } from '../../platform/service-context.ts';
import { sealPushToken } from './push-token-seal.ts';
import { type LegacyTokenTable, legacyTokenRows, sealLegacyRow } from './repo-push-seal.ts';

const BATCH = 100;
const MAX_BATCHES = 5;

/**
 * Seals push tokens that were stored plain before the seal existed. Bounded per run; the daily hook
 * finishes a large backlog over several days. A row whose token changed meanwhile is left to the
 * next re-register, which seals it.
 */
export async function sealLegacyPushTokens(
  ctx: ServiceContext,
  maxBatches = MAX_BATCHES,
): Promise<number> {
  let sealed = 0;
  for (const table of ['devices', 'registrations'] as LegacyTokenTable[]) {
    for (let i = 0; i < maxBatches; i++) {
      const rows = await legacyTokenRows(ctx.env.DB, table, BATCH);
      for (const row of rows) {
        const seal = await sealPushToken(
          ctx.env,
          row.deviceId,
          row.identityId,
          row.passId,
          row.pushToken,
        );
        if (await sealLegacyRow(ctx.env.DB, table, row, seal)) sealed++;
      }
      if (rows.length < BATCH) break;
    }
  }
  return sealed;
}
