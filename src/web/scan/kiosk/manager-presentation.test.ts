import { expect, it, vi } from 'vitest';
import type { TagRead } from '../../../shared/contracts/nfc-tag-read.ts';
import { ScanApiError } from '../api/errors.ts';
import type { ScanRequest } from '../api/scan-api-support.ts';
import { prepareManagerPresentation } from './manager-presentation.ts';

const operation = { actionId: 'entry', idempotencyKey: '01900000-0000-7000-8000-000000000001' };
const intent = { ...operation, signature: 'S'.repeat(43), expiresAt: 2000 };
const receipt = { state: 'reserved', presentation: 'P'.repeat(43), expiresAt: 3000 };
const tag: TagRead = {
  source: 'webnfc',
  tech: 'unknown',
  uid: '04abccaabbee01',
  ndef: { type: 'U', value: 'https://example.test/card' },
};
const path = '/kiosk/staff/profile-presentations';

function setup() {
  const request = vi.fn().mockResolvedValueOnce(intent).mockResolvedValue(receipt);
  const control = new AbortController();
  const start = (actionId = operation.actionId) =>
    prepareManagerPresentation(
      request as ScanRequest,
      actionId,
      operation.idempotencyKey,
      control.signal,
      () => 1000,
    );
  return { request, start, control };
}

it('arms one exact intent before the tap and recovers a missing reply only by operation', async () => {
  const f = setup();
  const read = await f.start();
  f.request.mockRejectedValueOnce(new Error('Lost reply'));
  await expect(read(tag)).resolves.toEqual({
    ...operation,
    reference: receipt.presentation,
    expiresAt: 3000,
  });
  await expect(read(tag)).rejects.toThrow('fresh card tap');
  expect(f.request.mock.calls.map((c) => c[1])).toEqual([`${path}/intent`, path, `${path}/status`]);
  expect(f.request.mock.calls[2]?.[3]).toEqual({ idempotencyKey: operation.idempotencyKey });
  expect(f.request.mock.calls[1]?.[3]).toEqual({ intent, evidence: { kind: 'sun', tag } });
  for (const call of f.request.mock.calls)
    expect(call[4]).toEqual({ sensitive: true, retry: false, signal: f.control.signal });
});

it('refuses a guessed action, a different operation and expired intent before collecting evidence', async () => {
  const f = setup();
  await expect(f.start('auto')).rejects.toThrow('specific action');
  await expect(f.start('other')).rejects.toThrow('expired');
  expect(f.request).toHaveBeenCalledTimes(1);
  const stale = setup();
  stale.request.mockReset().mockResolvedValueOnce({ ...intent, expiresAt: 1000 });
  await expect(stale.start()).rejects.toThrow('expired');
});

it('never exchanges a UID alone or incompatible reader output for a reservation', async () => {
  const f = setup();
  const read = await f.start();
  const { ndef, ...uid } = tag;
  expect(ndef).toBeDefined();
  for (const value of [
    uid,
    { ...tag, uidRandom: true },
    { ...tag, incomplete: true },
    { ...tag, source: 'keyboard' as const },
  ])
    await expect(read(value)).rejects.toThrow('fresh card tap');
  expect(f.request).toHaveBeenCalledTimes(1);
});

it('does not consult status on a refusal or a closed screen', async () => {
  const f = setup();
  const read = await f.start();
  f.request.mockRejectedValueOnce(new ScanApiError({ status: 403, code: 'DENIED' }));
  await expect(read(tag)).rejects.toMatchObject({ code: 'DENIED' });
  expect(f.request).toHaveBeenCalledTimes(2);
  const closed = setup();
  const later = await closed.start();
  closed.control.abort();
  await expect(later(tag)).rejects.toThrow();
  expect(closed.request).toHaveBeenCalledTimes(1);
});

it('cancels a reservation that arrived after the screen closed without forwarding proof', async () => {
  const f = setup();
  const read = await f.start();
  f.request.mockImplementationOnce(async () => {
    f.control.abort();
    return receipt;
  });
  await expect(read(tag)).rejects.toThrow('expired');
  expect(f.request.mock.calls[2]?.[1]).toEqual(`${path}/cancel`);
  expect(f.request.mock.calls[2]?.[3]).toEqual({ presentation: receipt.presentation });
});
