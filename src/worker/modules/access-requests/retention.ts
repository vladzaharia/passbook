import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { deleteByEmails, deleteEnded, deleteStale, materializeDone } from './repo-retention.ts';

const DAY = 86_400_000;
const KEEP_DAYS = 90;
const STALE_DAYS = 365;
const SLICE = 500;
const MAX_SLICES = 20;

/** Daily: close accepted requests, then drop declined and done ones after 90 days. Open requests with no live or accepted link go after 365 days without a resubmit. */
export async function dailyAccessRequests(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  const now = ctx.clock.now();
  try {
    await materializeDone(db, now);
    let deleted = 0;
    for (let i = 0; i < MAX_SLICES; i++) {
      const { changes } = await deleteEnded(db, now - KEEP_DAYS * DAY, SLICE);
      deleted += changes;
      if (changes < SLICE) break;
    }
    for (let i = 0; i < MAX_SLICES; i++) {
      const { changes } = await deleteStale(db, now, now - STALE_DAYS * DAY, SLICE);
      deleted += changes;
      if (changes < SLICE) break;
    }
    ctx.log.info('access.retention_done', { code: 'ACCESS_RETENTION_DONE', deleted });
  } catch (error) {
    ctx.log.error('access.retention_failed', {
      code: 'ACCESS_RETENTION_FAILED',
      kind: classifyD1Error(error)?.kind ?? 'unknown',
    });
  }
}

/** A person's own erasure: their addresses' requests go with them. Returns the rows removed. */
export const eraseAccessRequests = (ctx: ServiceContext, emails: readonly string[]) =>
  deleteByEmails(ctx.env.DB, emails);
