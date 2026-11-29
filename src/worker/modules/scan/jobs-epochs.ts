// Scan history by plan (billing E6). Each org keeps scans for the days its plan gave when the scan was
// written (`retention_epochs`), so a lower plan never deletes older history. The org's own retention value can
// only shorten that; a floor or a hold still binds. Orgs with epochs leave the platform pass. The sweep runs
// as a minute hook over a few orgs a tick (`minuteScanRetention`).
import { DATA_CLASSES } from '../../../shared/privacy/data-classes.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgRetention } from '../retention/plan.ts';
import { nextBatch } from '../retention/policy.ts';
import {
  clampEpochDays,
  epochOrgIds,
  epochWindows,
  readEpochs,
  syncEpochs,
} from '../retention/repo-epochs.ts';
import type { SweepTable } from '../retention/repo-sweep.ts';
import { sweepEpochWindow } from '../retention/sweep.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';

export const SCAN_EPOCH_KEY = 'scans.retentionDays';
const CURSOR = 'retention.cursor:scan_epochs';
const TABLES: SweepTable[] = ['scans', 'scan_offline', 'pass_notes'];

/** Orgs one minute tick sweeps: the whole tick stays far inside D1's 1,000 queries. */
export const EPOCH_ORGS_PER_TICK = 2;

const BOUNDS = { floor: DATA_CLASSES.scans.floor, ceiling: DATA_CLASSES.scans.ceiling };

/** Opens an epoch for each org whose plan value changed; cheap enough to run every minute. */
export const syncScanEpochs = (ctx: ServiceContext): Promise<void> =>
  syncEpochs(ctx.env.DB, SCAN_EPOCH_KEY, BOUNDS, ctx.clock.now());

/** Orgs the platform pass must leave alone because their scans age by epoch. */
export const scanEpochOrgs = (ctx: ServiceContext): Promise<string[]> =>
  epochOrgIds(ctx.env.DB, SCAN_EPOCH_KEY);

/** Deletes expired scans, offline reads and notes for a rotating batch of epoch orgs. Returns rows removed. */
export async function sweepScanEpochs(
  ctx: ServiceContext,
  orgIds: readonly string[],
  limit = EPOCH_ORGS_PER_TICK,
): Promise<number> {
  const stored = await readSystemValue(ctx.env.DB, CURSOR);
  const next = nextBatch(
    orgIds.map((orgId) => ({ orgId, days: 0, cutoff: 0 })),
    typeof stored === 'string' ? stored : null,
    limit,
  );
  let removed = 0;
  for (const { orgId } of next.batch) {
    const decision = (await orgRetention(ctx, orgId))[DATA_CLASSES.scans.cls];
    if (decision.kind === 'skip') continue;
    const own = decision.source === 'org' ? decision.days : null;
    for (const w of epochWindows(await readEpochs(ctx.env.DB, orgId, SCAN_EPOCH_KEY))) {
      const planned = clampEpochDays(own === null ? w.days : Math.min(w.days, own), BOUNDS);
      const days =
        decision.pendingShorterFrom === undefined ? planned : Math.max(planned, decision.days);
      for (const table of TABLES)
        removed += await sweepEpochWindow(ctx, 'scans', table, orgId, days, w);
    }
  }
  await writeSystemValue(ctx.env.DB, CURSOR, next.cursor, ctx.clock.now());
  return removed;
}

/** Minute `scan.retention`: opens missing epochs, then sweeps the next few epoch orgs from a rotating cursor. */
export async function minuteScanRetention(ctx: ServiceContext): Promise<void> {
  await syncScanEpochs(ctx);
  const epochs = await sweepScanEpochs(ctx, await scanEpochOrgs(ctx));
  if (epochs > 0) ctx.log.info('scan.retention', { epochs });
}
