import { addDays, localDate, startOfDay } from '../../../shared/zoned.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { orgRetention } from '../retention/plan.ts';
import { readOrgTimeZone } from '../scan/repo-org-clock.ts';
import {
  effectiveDaysOf,
  expiredSignatures,
  markSignaturesDeleted,
  orgsWithSignatures,
} from './repo-signature-retention.ts';
import { deleteSignatures } from './signature-store.ts';

const BATCH = 200;
const MAX_ORGS = 100;
/** Batches one run may spend; the rest waits for tomorrow. Daily hooks share a query budget. */
const MAX_BATCHES = 25;

/**
 * Daily: deletes signature objects older than their retention, then marks the rows. The days are the kiosk's
 * `signatureRetentionDays`, never above the org's `visitors` pass retention; an org under a legal hold is skipped
 * (so is a held pass). "Older" is counted in the org's own days (never UTC). A failed delete leaves the row for
 * the next run; a missing object counts as deleted.
 */
export async function sweepSignatures(ctx: ServiceContext): Promise<void> {
  let batches = 0;
  for (const orgId of await orgsWithSignatures(ctx.env.DB, MAX_ORGS)) {
    if (batches >= MAX_BATCHES) return;
    const pass = (await orgRetention(ctx, orgId)).visitors;
    if (pass.kind !== 'run') continue;
    const zone = await readOrgTimeZone(ctx.env.DB, orgId);
    const today = localDate(ctx.clock.now(), zone);
    for (const days of await effectiveDaysOf(ctx.env.DB, orgId, pass.days)) {
      const cutoff = startOfDay(addDays(today, -days), zone);
      let afterId = '';
      while (batches < MAX_BATCHES) {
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
          await deleteSignatures(
            ctx,
            rows.map((r) => r.key),
          );
          await markSignaturesDeleted(
            ctx.env.DB,
            rows.map((r) => r.id),
            ctx.clock.now(),
          );
          ctx.log.info('kiosk.signature_retention', { orgId, deleted: rows.length });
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
  }
}
