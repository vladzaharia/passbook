// Scan history by plan (billing E6). Each org keeps scans for the days its plan gave when the scan was
// written (`retention_epochs`), so a lower plan never deletes older history. The org's own retention value can
// only shorten that; a floor or a hold still binds. Orgs with epochs leave the platform pass. The sweep runs
// as a minute hook over a few orgs a tick (`minuteScanRetention`).
import { DATA_CLASSES } from '../../../shared/privacy/data-classes.ts';
import { countQueries } from '../../jobs/query-counter.ts';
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
const TABLES: SweepTable[] = [
  'scans',
  'scan_offline',
  'pass_notes',
  'scan_identifies',
  'scan_gates',
  'scan_presence',
];

/** Orgs one minute tick sweeps at most. */
export const EPOCH_ORGS_PER_TICK = 2;
/**
 * D1 allows 1,000 queries per invocation and every minute hook shares it: a tick stops starting work past this
 * many and resumes next tick. Each epoch window takes at most `WINDOW_CHUNKS` chunks (about 8 queries each).
 */
export const SCAN_RETENTION_QUERY_CAP = 250;
const WINDOW_CHUNKS = 2;

const BOUNDS = { floor: DATA_CLASSES.scans.floor, ceiling: DATA_CLASSES.scans.platformMax };
/** Rows written before epochs kept what the org set, else the platform default. */
const SEED = { ownKey: DATA_CLASSES.scans.key, defaultDays: DATA_CLASSES.scans.platformDefault };

/** Opens an epoch for each org whose plan value changed; cheap enough to run every minute. */
export const syncScanEpochs = (ctx: ServiceContext): Promise<void> =>
  syncEpochs(ctx.env.DB, SCAN_EPOCH_KEY, BOUNDS, ctx.clock.now(), SEED);

/** Orgs the platform pass must leave alone because their scans age by epoch. */
export const scanEpochOrgs = (ctx: ServiceContext): Promise<string[]> =>
  epochOrgIds(ctx.env.DB, SCAN_EPOCH_KEY);

/**
 * Deletes expired scans, offline reads and notes for a rotating batch of epoch orgs, until `spent()` reaches
 * `cap` queries. An org the tick did not finish (budget spent, or a window at its chunk cap) is visited again
 * next tick: the cursor stays before it. Returns rows removed.
 */
export async function sweepScanEpochs(
  ctx: ServiceContext,
  orgIds: readonly string[],
  limit = EPOCH_ORGS_PER_TICK,
  spent: () => number = () => 0,
  cap = SCAN_RETENTION_QUERY_CAP,
  windowChunks = WINDOW_CHUNKS,
): Promise<number> {
  const stored = await readSystemValue(ctx.env.DB, CURSOR);
  const from = typeof stored === 'string' ? stored : null;
  const next = nextBatch(
    orgIds.map((orgId) => ({ orgId, days: 0, cutoff: 0 })),
    from,
    limit,
  );
  let removed = 0;
  let cursor = from;
  let unfinished = false;
  for (const { orgId } of next.batch) {
    const decision = (await orgRetention(ctx, orgId))[DATA_CLASSES.scans.cls];
    let finished = true;
    if (decision.kind !== 'skip') {
      const own = decision.source === 'org' ? decision.days : null;
      for (const w of epochWindows(await readEpochs(ctx.env.DB, orgId, SCAN_EPOCH_KEY))) {
        const planned = clampEpochDays(own === null ? w.days : Math.min(w.days, own), BOUNDS);
        const days =
          decision.pendingShorterFrom === undefined ? planned : Math.max(planned, decision.days);
        for (const table of TABLES) {
          if (spent() >= cap) {
            finished = false;
            break;
          }
          const r = await sweepEpochWindow(ctx, 'scans', table, orgId, days, w, windowChunks);
          removed += r.removed;
          if (r.capped) finished = false;
        }
        if (spent() >= cap) finished = false;
      }
    }
    if (!finished) {
      unfinished = true;
      break;
    }
    cursor = orgId;
  }
  await writeSystemValue(ctx.env.DB, CURSOR, unfinished ? cursor : next.cursor, ctx.clock.now());
  return removed;
}

/** Minute `scan.retention`: opens missing epochs, then sweeps the next few epoch orgs from a rotating cursor. */
export async function minuteScanRetention(ctx: ServiceContext): Promise<void> {
  const counter = countQueries(ctx.env);
  const counted: ServiceContext = { ...ctx, env: counter.env };
  await syncScanEpochs(counted);
  const epochs = await sweepScanEpochs(
    counted,
    await scanEpochOrgs(counted),
    EPOCH_ORGS_PER_TICK,
    counter.count,
  );
  if (epochs > 0) ctx.log.info('scan.retention', { epochs });
}
