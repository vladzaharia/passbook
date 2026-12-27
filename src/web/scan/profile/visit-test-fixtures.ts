import { vi } from 'vitest';
import { ApiError } from '../../lib/errors.ts';
import { toFail } from '../api/to-fail.ts';
import { createInputClaims } from '../input/claim.ts';
import { fixtureInput, fixtureOutcome, states } from '../machine/fixtures.test-support.ts';
import { fakeClock, fakeDeps, flush } from '../machine/store.test-support.ts';
import { createScanStore } from '../machine/store.ts';
import { createVisitController } from './visit-controller.ts';

export const stop = new ApiError({ code: 'SCAN_PASS_CHANGED', status: 409 });
export const review = { step: 'review', request: { attemptId: 'attempt' } };
export const staff = { step: 'wait', attemptId: 'attempt' };
export const grant = { step: 'continue', continuation: 'attempt' };
export const tag = {
  uid: '04AABBCCDDEE01',
  tech: 'isodep',
  source: 'native',
  ndef: { type: 'U', value: 'https://passbook.mobile/t/synthetic' },
} as const;
export function setup() {
  const clock = fakeClock();
  const f = fakeDeps(clock);
  const claims = createInputClaims({ origins: [], clock, ids: f.deps.ids });
  const api = {
    bindProfileResetTarget: vi
      .fn()
      .mockResolvedValue({ invitationId: 'reset', actionId: 'check_in' }),
    prepareProfileReferral: vi
      .fn()
      .mockResolvedValue({ dispatchRef: 'private', expiresAt: clock.now() + 80000 }),
    cancelProfileReferral: vi.fn().mockResolvedValue({ cancelled: true }),
    profileCustomer: vi.fn().mockResolvedValue({ step: 'stopped' }),
    profilePreflight: vi.fn().mockResolvedValue(review),
    presentationIntent: vi.fn().mockResolvedValue({ signature: 'signed' }),
    reservePresentation: vi.fn().mockResolvedValue({
      state: 'reserved',
      presentation: 'opaque',
      expiresAt: clock.now() + 15_000,
    }),
    presentationStatus: vi.fn(),
    redeemPresentation: vi.fn().mockResolvedValue(fixtureOutcome('ok')),
    cancelPresentation: vi.fn().mockResolvedValue({ state: 'cancelled' }),
  };
  const visit = createVisitController(api, claims, clock);
  const initial = states.ready();
  const decide = vi.fn();
  const store = createScanStore(
    { ...f.deps, toFail, visit, offline: { decide, identify: vi.fn() } },
    { ...initial, offline: { ...initial.offline, mode: 'list' } },
  );
  async function read(denied = true) {
    if (denied) f.api.act.mockRejectedValueOnce(stop);
    store.dispatch({ type: 'read', input: fixtureInput() });
    await flush();
  }
  return { api, visit, claims, clock, store, act: f.api.act, unsure: f.unsure, decide, read };
}
export const start = {
  clientTs: 1000,
  actionId: 'auto',
  idempotencyKey: 'key',
  input: { method: 'nfc', tag },
} as const;
