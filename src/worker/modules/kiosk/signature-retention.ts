import { DATA_CLASSES } from '../../../shared/privacy/data-classes.ts';
import { addDays, localDate, startOfDay } from '../../../shared/zoned.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgRetention } from '../retention/plan.ts';
import { readPlatformRaw } from '../retention/repo.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import { readSystemValue, writeSystemValue } from '../settings/repo.ts';
import {
  effectiveDaysOf,
  expiredSignatures,
  markSignaturesDeleted,
  orgIdsAfter,
  orgsWithOldSignatures,
  stillDeletable,
} from './repo-signature-retention.ts';
import { sweepOrphanSignatures } from './signature-orphans.ts';
import { deleteSignatures } from './signature-store.ts';

// One batch is one IN list, and D1 binds at most 100 variables.
const BATCH = 90;
const MAX_ORGS = 100;
/** Batches one org may spend in a run, so a backlog in one org cannot starve the rest. */
const ORG_BATCHES = 5;
/** Batches one run may spend; the rest waits for tomorrow. Daily hooks share a query budget. */
const MAX_BATCHES = 25;
const CURSOR = 'kiosk.signatureRetentionCursor';
const ORPHAN_ORGS = 25;
const ORPHAN_CURSOR = 'kiosk.signatureOrphanOrgCursor';

/**
 * Daily: deletes signature objects older than their retention, then marks the rows. The days are the ones stored
 * on the acceptance, else the kiosk's `signatureRetentionDays`, never above the org's `visitors` pass retention; an
 * org under a legal hold is skipped (so is a held pass). "Older" is counted in the org's own days (never UTC). A
 * failed delete leaves the row for the next run; a missing object counts as deleted. Only orgs with a signature old
 * enough to expire are visited, resuming after the org the last run reached; an org with work left is logged.
 */
export async function sweepSignatures(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  const stored = await readSystemValue(db, CURSOR);
  let after = typeof stored === 'string' ? stored : '';
  const platformDays = await platformVisitorDays(db);
  let orgs = await orgsWithOldSignatures(db, { after, now, limit: MAX_ORGS, platformDays });
  if (orgs.length < MAX_ORGS && after !== '') {
    orgs = [
      ...orgs,
      ...(await orgsWithOldSignatures(db, {
        after: '',
        now,
        limit: MAX_ORGS - orgs.length,
        platformDays,
      })),
    ];
  }
  let batches = 0;
  for (const orgId of [...new Set(orgs)]) {
    if (batches >= MAX_BATCHES) break;
    after = orgId;
    batches += await sweepOrg(ctx, orgId, MAX_BATCHES - batches);
  }
  await writeSystemValue(db, CURSOR, after, ctx.clock.now());
  await sweepOrphans(ctx);
}

/** The platform's visitors retention in days, or null when it is unset or not a whole number of days. */
async function platformVisitorDays(db: D1Database): Promise<number | null> {
  const raw = (await readPlatformRaw(db)).get(DATA_CLASSES.visitors.key);
  return Number.isInteger(raw) && (raw as number) > 0 ? (raw as number) : null;
}

async function sweepOrg(ctx: ServiceContext, orgId: string, room: number): Promise<number> {
  const pass = (await orgRetention(ctx, orgId)).visitors;
  if (pass.kind !== 'run') return 0;
  const zone = await readOrgTimeZone(ctx.env.DB, orgId);
  const today = localDate(ctx.clock.now(), zone);
  const cap = Math.min(ORG_BATCHES, room);
  let batches = 0;
  let more = false;
  for (const days of await effectiveDaysOf(ctx.env.DB, orgId, pass.days)) {
    const cutoff = startOfDay(addDays(today, -days), zone);
    let afterId = '';
    for (;;) {
      if (batches >= cap) {
        more =
          more || (await hasExpired(ctx, { orgId, passDays: pass.days, days, cutoff, afterId }));
        break;
      }
      const rows = await expiredSignatures(ctx.env.DB, {
        orgId,
        passDays: pass.days,
        days,
        cutoff,
        afterId,
        limit: BATCH,
      });
      if (rows.length === 0) break;
      batches++;
      afterId = rows[rows.length - 1]?.id ?? afterId;
      try {
        // A hold or a reseal since the read takes a row out; the next run reads it again.
        const due = await stillDeletable(ctx.env.DB, orgId, rows);
        await deleteSignatures(
          ctx,
          due.flatMap((r) => (r.key ? [r.key] : [])),
        );
        await markSignaturesDeleted(ctx.env.DB, due, ctx.clock.now());
        ctx.log.info('kiosk.signature_retention', { orgId, deleted: due.length });
      } catch (error) {
        ctx.log.error('kiosk.signature_retention_failed', {
          orgId,
          code: 'KIOSK_SIGNATURE_RETENTION',
          error,
        });
      }
      if (rows.length < BATCH) break;
    }
  }
  if (more)
    ctx.log.warn('kiosk.signature_retention_backlog', {
      orgId,
      code: 'KIOSK_SIGNATURE_RETENTION_BACKLOG',
    });
  return batches;
}

const hasExpired = async (
  ctx: ServiceContext,
  q: { orgId: string; passDays: number; days: number; cutoff: number; afterId: string },
): Promise<boolean> => (await expiredSignatures(ctx.env.DB, { ...q, limit: 1 })).length > 0;

/** A few orgs a run, round robin: objects no live acceptance owns. A failure is logged and the next run retries. */
async function sweepOrphans(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const stored = await readSystemValue(db, ORPHAN_CURSOR);
  const after = typeof stored === 'string' ? stored : '';
  let orgs = await orgIdsAfter(db, after, ORPHAN_ORGS);
  if (orgs.length < ORPHAN_ORGS && after !== '')
    orgs = [...orgs, ...(await orgIdsAfter(db, '', ORPHAN_ORGS - orgs.length))];
  for (const orgId of [...new Set(orgs)]) {
    try {
      const removed = await sweepOrphanSignatures(ctx, orgId);
      if (removed > 0) ctx.log.info('kiosk.signature_orphans', { orgId, removed });
    } catch (error) {
      ctx.log.error('kiosk.signature_orphans_failed', {
        orgId,
        code: 'KIOSK_SIGNATURE_ORPHANS',
        error,
      });
    }
  }
  const last = orgs.at(-1);
  if (last !== undefined) await writeSystemValue(db, ORPHAN_CURSOR, last, ctx.clock.now());
}
