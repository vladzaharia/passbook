import { ScanApiError } from '../api/scan-api.ts';
import type { EffectEnv } from './effects.ts';
import type { KioskEffect } from './types.ts';

/** The grant calls. Once sent they are not cancelled: the admit may already stand, and a late answer is dropped by epoch. */
export async function runApprove(
  fx: Extract<KioskEffect, { t: 'approve' | 'approvePin' }>,
  env: EffectEnv,
): Promise<void> {
  try {
    const view =
      fx.t === 'approve'
        ? await env.api.approve({ grant: fx.grant })
        : await env.api.approvePin({ grant: fx.grant, pin: fx.pin });
    env.dispatch({ type: 'view', epoch: fx.epoch, source: 'approve', view });
  } catch (error) {
    const error$ = error instanceof ScanApiError ? error.code : 'server_error';
    env.dispatch({ type: 'approveFail', epoch: fx.epoch, error: error$ });
  }
}
