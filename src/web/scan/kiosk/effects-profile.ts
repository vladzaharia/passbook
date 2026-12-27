import type { EffectEnv } from './effects.ts';
import type { KioskEffect } from './types.ts';

type Scan = Extract<KioskEffect, { t: 'scan' }>;

// The original code stays on this stack. A protected answer never re-enters the ordinary scan path.
export async function profileScan(fx: Scan, env: EffectEnv) {
  const signal = env.signal();
  const { api, dispatch } = env;
  const id = env.newId();
  const desk = () => dispatch({ type: 'profileFinish', epoch: fx.epoch, result: 'desk' });
  if (fx.method === 'nfc' || fx.approves) return desk();
  try {
    const step = await api.profilePreflight(
      {
        idempotencyKey: id,
        actionId: 'auto',
        input: { code: fx.code, method: fx.method === 'hid' ? 'wedge' : 'camera' },
      },
      signal,
    );
    if (signal.aborted) {
      if (step.step === 'review' || step.step === 'wait') {
        const attemptId = step.step === 'review' ? step.request.attemptId : step.attemptId;
        await api.profileCustomer(attemptId, { operation: 'cancel' });
      }
      return;
    }
    if (step.step === 'review') {
      dispatch({ type: 'profileReview', epoch: fx.epoch, request: step.request });
      return;
    }
    if (step.step === 'wait') await api.profileCustomer(step.attemptId, { operation: 'cancel' });
    if (step.step !== 'none') return desk();
    const view = await api.scan(
      { code: fx.code, method: fx.method, scanId: id },
      { signal, retry: false },
    );
    if (signal.aborted) return;
    env.scanSent(id);
    dispatch({ type: 'view', epoch: fx.epoch, source: 'pass', view, scanId: id });
  } catch {
    if (!signal.aborted) desk();
    else env.report('kiosk.profile_cleanup_failed', new Error('Unable to close a private visit.'));
  }
}
