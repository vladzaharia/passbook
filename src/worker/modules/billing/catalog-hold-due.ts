import { raises } from '../../../shared/entitlement-impact.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { audit, impactOf } from './catalog-hold.ts';
import { sendGrewMail } from './catalog-hold-mail.ts';
import {
  dueHolds,
  type HoldRow,
  writeHoldCancelByJob,
  writeHoldStart,
} from './repo-catalog-hold.ts';
import type { RunStart } from './repo-catalog-publish.ts';
import { presetIds } from './repo-catalog-publish-reads.ts';

const MINUTE = 60_000;
/** A hold that could not start this long after it fell due logs as an error, not a warning. */
const OVERDUE_ERROR_MS = 60 * MINUTE;

/** The raised keys the hold was mailed for, against what the plans' presets would raise now. */
async function grewSince(ctx: ServiceContext, hold: HoldRow): Promise<string[]> {
  const held = new Set(JSON.parse(hold.raises) as string[]);
  const now = (await impactOf(ctx, hold.version)).changes.filter(raises);
  return [...new Set(now.map((c) => c.key))].filter((k) => !held.has(k));
}

/** A preset edit during the hold raised more than was announced: the hold is cancelled and the admins are told to publish again. */
async function cancelGrown(ctx: ServiceContext, hold: HoldRow, keys: string[]): Promise<void> {
  try {
    await writeHoldCancelByJob(
      ctx,
      hold,
      audit('system', undefined, 'platform.catalog.publish_cancel', hold.version, {
        holdId: hold.id,
        grew: keys,
      }),
    );
  } catch (error) {
    ctx.log.warn('billing.catalog_hold_due', {
      code: 'CATALOG_HOLD_NOT_STARTED',
      holdId: hold.id,
      error,
    });
    return;
  }
  ctx.log.error('billing.catalog_hold_due', {
    code: 'CATALOG_HOLD_IMPACT_GREW',
    version: hold.version,
    holdId: hold.id,
    keys: keys.length,
  });
  await sendGrewMail(ctx, { version: hold.version, keys });
}

/** Cron `billing.catalog_hold_due`: publishes each due, uncancelled hold once and queues its run. */
export async function startDueHolds(ctx: ServiceContext): Promise<void> {
  const db = ctx.env.DB;
  for (const hold of await dueHolds(db, ctx.clock.now())) {
    const grew = await grewSince(ctx, hold);
    if (grew.length) {
      await cancelGrown(ctx, hold, grew);
      continue;
    }
    const run: RunStart = {
      id: ctx.ids.id(),
      version: hold.version,
      kind: 'publish',
      movePrices: hold.move_prices,
      noticeDays: hold.notice_days,
      presetsTotal: (await presetIds(db, hold.version)).length,
      by: hold.created_by,
      now: ctx.clock.now(),
    };
    try {
      await writeHoldStart(
        ctx,
        hold,
        run,
        audit('system', undefined, 'platform.catalog.publish', hold.version, {
          movePrices: hold.move_prices,
          noticeDays: hold.notice_days,
          presets: run.presetsTotal,
          holdId: hold.id,
        }),
      );
    } catch (error) {
      // A cancel, a running publish or a version that moved on: the claim did not land, so the next tick looks again.
      const overdue = ctx.clock.now() - hold.scheduled_for > OVERDUE_ERROR_MS;
      ctx.log[overdue ? 'error' : 'warn']('billing.catalog_hold_due', {
        code: 'CATALOG_HOLD_NOT_STARTED',
        holdId: hold.id,
        error,
      });
      continue;
    }
    await ctx.env.JOBS.send({ kind: 'catalog.publish_move', runId: run.id });
    ctx.log.info('billing.catalog_hold_due', {
      version: hold.version,
      holdId: hold.id,
      runId: run.id,
    });
  }
}
