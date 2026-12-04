import { run } from '../../platform/db.ts';
import type { ServiceContext } from '../../platform/service-context.ts';
import { badgeStaffOf } from '../apple/repo-takeover.ts';
import { recordAudit } from '../audit/service.ts';
import { rotateRollingNow } from '../passes/rolling-rotate.ts';
import { mailBadgeNotice } from '../scan/staff-badge-notice.ts';
import type { GoogleGenericProjection } from './google-projection.ts';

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

/**
 * A second save of a linked badge's Google object was just counted (`held_at` is set, once). Every step is
 * independent and a failure is logged with a code, never raised: the callback is already stored, so a
 * redelivery would not reach the hold again. The overlay needs only `held_at` and a dirty mark.
 */
export async function holdGoogleBadge(
  ctx: ServiceContext,
  held: { instanceId: string; orgId: string; passId: string; mode: 'live' | 'test' },
): Promise<void> {
  const { orgId, passId } = held;
  ctx.log.warn('wallet.google_second_save', { orgId, code: 'BADGE_GOOGLE_SECOND_SAVE' });
  const step = async (name: string, work: () => Promise<unknown>) => {
    try {
      await work();
    } catch {
      // Errors here can carry provider or key material, so none is logged.
      ctx.log.error('wallet.google_second_save_step', {
        orgId,
        code: 'BADGE_GOOGLE_HOLD_FAILED',
        step: name,
      });
    }
  };
  // The overlay is written by the next sync, whether or not the seed rotates.
  await step('dirty', () =>
    run(
      ctx.env.DB,
      `INSERT INTO wallet_provider_instance_dirty(instance_id, generation) VALUES (?, 1)
      ON CONFLICT(instance_id) DO UPDATE SET generation = generation + 1, next_attempt_at = 0`,
      [held.instanceId],
    ),
  );
  await step('rotate', () => rotateRollingNow(ctx, { id: passId, orgId }, 'google_second_save'));
  await step('audit', () =>
    recordAudit(ctx, {
      orgId,
      actorType: 'system',
      action: 'wallet.google_second_save',
      targetType: 'pass',
      targetId: passId,
      detail: { instanceId: held.instanceId },
    }),
  );
  await step('notice', async () => {
    const staff = await badgeStaffOf(ctx.env.DB, passId);
    await mailBadgeNotice(ctx, {
      orgId,
      mode: held.mode,
      kind: 'google_second_save',
      staffName: staff?.staffName ?? 'A staff member',
      passIds: [passId],
    });
  });
}
