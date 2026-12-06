import { classifyD1Error } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { badgeStaffOf } from '../apple/repo-takeover.ts';
import { recordAudit } from '../audit/service.ts';
import { rotateRollingNow } from '../passes/rolling-rotate.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import type { GoogleGenericProjection } from './google-projection.ts';
import {
  type HoldStep,
  holdStepDone,
  markInstanceDirty,
  pendingHoldSteps,
} from './repo-google-badge-saves.ts';

/** The write of a held badge: INACTIVE and no code fields, so no copy on any phone can show a code (bl15 §4). */
export function heldGoogleOverlay(projection: GoogleGenericProjection): GoogleGenericProjection {
  const {
    barcode: _s,
    rotatingBarcode: _r,
    ...rest
  } = projection as GoogleGenericProjection & {
    rotatingBarcode?: unknown;
  };
  return { ...rest, state: 'INACTIVE' } as GoogleGenericProjection;
}

const RETRY_AFTER_MS = 300_000;

/**
 * Runs the hold steps of this instance that have not landed (rotate, audit, notice). `held_at` and the dirty
 * mark are already committed with the receipt, so the INACTIVE overlay does not depend on any step. A failing
 * step is logged with a code and stays pending: the instance is marked dirty again, and the next sync (which
 * calls this while the instance is held) retries it. A step that landed is never repeated.
 */
export async function runHoldSteps(ctx: ServiceContext, instanceId: string): Promise<void> {
  const pending = await pendingHoldSteps(ctx.env.DB, instanceId);
  if (!pending) return;
  const { orgId, passId, mode } = pending;
  const work: Record<HoldStep, () => Promise<unknown>> = {
    rotate: async () => {
      if (!(await rotateRollingNow(ctx, { id: passId, orgId }, 'google_second_save')))
        ctx.log.warn('wallet.google_second_save_not_rotated', {
          orgId,
          code: 'BADGE_GOOGLE_HOLD_NOT_ROTATED',
        });
    },
    audit: () =>
      recordAudit(ctx, {
        orgId,
        actorType: 'system',
        action: 'wallet.google_second_save',
        targetType: 'pass',
        targetId: passId,
        detail: { instanceId },
      }),
    notice: async () => {
      const staff = await badgeStaffOf(ctx.env.DB, passId);
      await mailBadgeNotice(ctx, {
        orgId,
        mode,
        kind: 'google_second_save',
        staffName: staff?.staffName ?? 'A staff member',
        passIds: [passId],
      });
    },
  };
  let remaining = [...pending.steps];
  for (const name of pending.steps) {
    try {
      await work[name]();
      remaining = remaining.filter((s) => s !== name);
      await holdStepDone(ctx.env.DB, { instanceId, orgId }, remaining);
    } catch (error) {
      // The message can carry provider or key material, so only its class is logged.
      ctx.log.error('wallet.google_second_save_step', {
        orgId,
        code: 'BADGE_GOOGLE_HOLD_FAILED',
        step: name,
        d1: classifyD1Error(error)?.kind ?? null,
        errorName: error instanceof Error ? error.name : 'unknown',
      });
    }
  }
  if (remaining.length)
    await markInstanceDirty(ctx.env.DB, instanceId, ctx.clock.now() + RETRY_AFTER_MS).catch(() =>
      ctx.log.error('wallet.google_second_save_step', {
        orgId,
        code: 'BADGE_GOOGLE_HOLD_FAILED',
        step: 'retry_mark',
      }),
    );
}

/** A second save of a linked badge's Google object was just counted: log it, then run the steps. */
export async function holdGoogleBadge(
  ctx: ServiceContext,
  held: { instanceId: string; orgId: string },
): Promise<void> {
  ctx.log.warn('wallet.google_second_save', {
    orgId: held.orgId,
    code: 'BADGE_GOOGLE_SECOND_SAVE',
  });
  await runHoldSteps(ctx, held.instanceId);
}
