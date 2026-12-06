import { ScanApiError } from '../api/scan-api.ts';
import type { EffectEnv } from './effects.ts';
import { STALE_CODE } from './reduce-approve.ts';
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
    // A call that may or may not have landed (network, 5xx) is never resent: the sheet says to scan the badge again.
    const unsure = !(error instanceof ScanApiError) || error.status >= 500;
    env.dispatch({
      type: 'approveFail',
      epoch: fx.epoch,
      error: unsure ? STALE_CODE : (error as ScanApiError).code,
    });
  }
}
