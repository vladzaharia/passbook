// Audit history by plan (billing E10). Each org keeps an entry for the days its plan gave when the entry was
// written (`retention_epochs`, key `audit.retentionDays`), so a lower plan never deletes older history. The
// first epoch covers every row that exists, with what those rows kept before (the platform
// `retention.auditDays`, never less than the plan value). Rows with no org, and orgs without epochs, follow
// `retention.auditDays`. One minute hook does both in bounded slices.
import { countQueries } from '../../jobs/query-counter.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { nextBatch } from '../retention/policy.ts';
import { epochOrgIds, epochWindows, readEpochs, syncEpochs } from '../retention/repo-epochs.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import { getPlatformSettings } from '../settings/service.ts';
import { deleteAuditNoEpoch, deleteAuditNoOrg, deleteAuditWindow } from './repo-retention.ts';

export const AUDIT_EPOCH_KEY = 'audit.retentionDays';
const CURSOR = 'retention.cursor:audit_epochs';
const DAY_MS = 86_400_000;
const BATCH = 1000;

/** Orgs one tick visits at most, chunks per window and per platform pass, and D1 queries a tick may start. */
export const AUDIT_ORGS_PER_TICK = 20;
export const AUDIT_WINDOW_CHUNKS = 2;
export const AUDIT_PLATFORM_CHUNKS = 3;
export const AUDIT_RETENTION_QUERY_CAP = 250;

/** The platform floor of `retention.auditDays` (its schema minimum, held by a test), the 7-year ceiling, and the stored value of no limit (never purged). */
/** The most `retention.auditDays` allows (held by a test); a first epoch may hold up to it. */
export const AUDIT_SETTING_MAX = 3650;
export const AUDIT_BOUNDS = { floor: 365, ceiling: 2555, forever: 36_500 };

/** Opens an epoch for each org whose plan value changed; `platformDays` seeds the first one. */
export const syncAuditEpochs = (ctx: ServiceContext, platformDays: number): Promise<void> =>
  syncEpochs(ctx.env.DB, AUDIT_EPOCH_KEY, AUDIT_BOUNDS, ctx.clock.now(), {
    ownKey: 'retention.auditDays',
    defaultDays: platformDays,
    maxDays: AUDIT_SETTING_MAX,
  });

/** Entries of rotating epoch orgs, until `spent()` reaches `cap` queries. An unfinished org is visited again next tick. Returns rows removed. */
export async function sweepAuditEpochs(
  ctx: ServiceContext,
  orgIds: readonly string[],
  spent: () => number = () => 0,
  cap = AUDIT_RETENTION_QUERY_CAP,
  limit = AUDIT_ORGS_PER_TICK,
  windowChunks = AUDIT_WINDOW_CHUNKS,
): Promise<number> {
  const stored = await readSystemValue(ctx.env.DB, CURSOR);
  const from = typeof stored === 'string' ? stored : null;
  const next = nextBatch(
    orgIds.map((orgId) => ({ orgId, days: 0, cutoff: 0 })),
    from,
    limit,
  );
  const now = ctx.clock.now();
  let removed = 0;
  let cursor = from;
  let unfinished = false;
  for (const { orgId } of next.batch) {
    let finished = true;
    for (const w of epochWindows(await readEpochs(ctx.env.DB, orgId, AUDIT_EPOCH_KEY))) {
      if (w.days >= AUDIT_BOUNDS.forever) continue;
      const cutoff = now - w.days * DAY_MS;
      for (let i = 0; i < windowChunks; i++) {
        if (spent() >= cap) {
          finished = false;
          break;
        }
        const n = await deleteAuditWindow(ctx.env.DB, orgId, w, cutoff, BATCH);
        removed += n;
        if (n < BATCH) break;
        if (i === windowChunks - 1) finished = false;
      }
      if (!finished) break;
    }
    if (!finished) {
      unfinished = true;
      break;
    }
    cursor = orgId;
  }
  await writeSystemValue(ctx.env.DB, CURSOR, unfinished ? cursor : next.cursor, now);
  return removed;
}

/** Minute `audit.retention`: opens missing epochs, ages platform-pass rows, then sweeps the next epoch orgs. */
export async function minuteAudit(ctx: ServiceContext): Promise<void> {
  const counter = countQueries(ctx.env);
  const counted: ServiceContext = { ...ctx, env: counter.env };
  const { 'retention.auditDays': days } = await getPlatformSettings(counted);
  await syncAuditEpochs(counted, days);
  const cutoff = ctx.clock.now() - days * DAY_MS;
  let platform = 0;
  for (let i = 0; i < AUDIT_PLATFORM_CHUNKS && counter.count() < AUDIT_RETENTION_QUERY_CAP; i++) {
    const n = await deleteAuditNoOrg(counted.env.DB, cutoff, BATCH);
    platform += n;
    if (n < BATCH) break;
  }
  for (let i = 0; i < AUDIT_PLATFORM_CHUNKS && counter.count() < AUDIT_RETENTION_QUERY_CAP; i++) {
    const n = await deleteAuditNoEpoch(counted.env.DB, AUDIT_EPOCH_KEY, cutoff, BATCH);
    platform += n;
    if (n < BATCH) break;
  }
  const epochs = await sweepAuditEpochs(
    counted,
    await epochOrgIds(counted.env.DB, AUDIT_EPOCH_KEY),
    counter.count,
  );
  if (platform + epochs > 0) ctx.log.info('audit.retention', { platform, epochs, days });
}
