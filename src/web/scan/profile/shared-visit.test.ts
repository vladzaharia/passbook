import { expect, it, vi } from 'vitest';
import vectors from '../../../../test/vectors/shared-sun-capture.json';
import { SharedCaptureEventSchema } from '../../../shared/contracts/shared-sun-capture.ts';
import { flush } from '../machine/store.test-support.ts';
import { grant, setup, staff, tag } from './visit-test-fixtures.ts';

function fixture() {
  const f = setup();
  const reply = SharedCaptureEventSchema.parse(vectors.valid[2]);
  if (reply.event !== 'sharedSunCapture') throw new Error('Missing envelope.');
  const expiresAt = f.clock.now() + 90_000;
  const capture = vi.fn().mockResolvedValue(reply.sealed);
  const reserve = vi
    .fn()
    .mockResolvedValue({ state: 'reserved', presentation: 'opaque', expiresAt });
  f.api.presentationIntent.mockImplementation(async (operation) => ({
    ...operation,
    signature: 'signed',
    expiresAt,
  }));
  f.api.profilePreflight.mockResolvedValueOnce(staff).mockResolvedValueOnce(grant);
  f.api.redeemPresentation.mockResolvedValue({
    kind: 'ok',
    scanId: 'visit',
    action: { kind: 'check_in' },
  });
  const end = vi.fn();
  const start = () => f.visit.startShared({ capture, reserve }, end);
  return { ...f, reply, capture, reserve, start, end };
}

it('arms one sealed read and uses only the exact reviewed visit to recover a lost admission', async () => {
  const f = fixture();
  f.api.redeemPresentation.mockRejectedValueOnce({ status: 0 });
  expect(f.start()).toBe(true);
  expect(f.start()).toBe(false);
  expect(f.claims.route({ method: 'nfc', tag })).toBe(true);
  await flush();
  expect(f.visit.snapshot()).toEqual({ step: 'staff', attemptId: 'attempt' });
  const operation = f.api.presentationIntent.mock.calls[0]?.[0];
  expect(operation).toEqual({ actionId: 'check_in', idempotencyKey: expect.any(String) });
  expect(f.reserve).toHaveBeenCalledWith(
    { intent: expect.objectContaining(operation), sealed: f.reply.sealed },
    expect.anything(),
  );
  expect(f.api.profilePreflight).toHaveBeenCalledWith(
    { ...operation, input: { presentation: 'opaque' } },
    expect.anything(),
  );
  expect(f.api.redeemPresentation).not.toHaveBeenCalled();
  f.visit.respond('retap');
  f.visit.respond('staff');
  f.visit.respond('matched');
  f.visit.respond('matched');
  await flush();
  expect(f.visit.snapshot()).toEqual({ step: 'shared-result', accepted: true });
  expect(f.api.redeemPresentation).toHaveBeenCalledTimes(2);
  expect(f.api.redeemPresentation.mock.calls[0]?.[0]).toEqual({
    idempotencyKey: operation.idempotencyKey,
    presentation: 'opaque',
    continuation: 'attempt',
  });
  expect(f.api.redeemPresentation.mock.calls[0]?.[0]).toBe(
    f.api.redeemPresentation.mock.calls[1]?.[0],
  );
  expect(f.capture).toHaveBeenCalledOnce();
  expect(f.api.reservePresentation).not.toHaveBeenCalled();
  expect(f.act).not.toHaveBeenCalled();
  f.visit.cancel();
  expect(f.claims.held()).toBe(false);
  expect(f.api.cancelPresentation).not.toHaveBeenCalled();
});

it.each([
  'intent',
  'explicit denial',
  'wrong expiry',
  'offline',
  'cancel',
  'actor change',
] as const)('does not fall back to a raw read after %s', async (cause) => {
  const f = fixture();
  if (cause === 'intent') f.api.presentationIntent.mockResolvedValueOnce({ actionId: 'other' });
  if (cause === 'explicit denial') f.reserve.mockRejectedValueOnce({ status: 403 });
  if (cause === 'wrong expiry')
    f.reserve.mockResolvedValueOnce({ state: 'reserved', presentation: 'other', expiresAt: 0 });
  expect(f.start()).toBe(true);
  await flush();
  if (cause === 'offline') f.store.dispatch({ type: 'online', online: false });
  if (cause === 'cancel') f.visit.cancel();
  if (cause === 'actor change') f.visit.invalidate();
  f.visit.respond('retap');
  await flush();
  expect(f.api.reservePresentation).not.toHaveBeenCalled();
  expect(f.api.presentationStatus).not.toHaveBeenCalled();
  expect(f.api.redeemPresentation).not.toHaveBeenCalled();
  expect(f.act).not.toHaveBeenCalled();
  if (cause === 'offline' || cause === 'cancel' || cause === 'actor change') {
    expect(f.api.cancelPresentation).toHaveBeenCalledExactlyOnceWith('opaque');
    expect(f.visit.active()).toBe(false);
  } else {
    expect(f.visit.snapshot()).toEqual({ step: 'desk' });
    expect(f.api.profilePreflight).not.toHaveBeenCalled();
  }
});
