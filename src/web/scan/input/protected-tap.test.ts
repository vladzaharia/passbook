import { describe, expect, it, vi } from 'vitest';
import { createInputClaims } from './claim.ts';
import { beginProtectedTap } from './protected-tap.ts';
import type { RawRead } from './types.ts';

const operation = { idempotencyKey: 'operation', actionId: 'check_in' };
const intent = { ...operation, expiresAt: 1_000_000, signature: 'signed' };
const receipt = { state: 'reserved' as const, presentation: 'opaque', expiresAt: 1_000_000 };
const read: RawRead = {
  method: 'nfc',
  tag: {
    uid: '04AABBCCDDEE01',
    tech: 'isodep',
    source: 'native',
    ndef: { type: 'U', value: 'https://passbook.mobile/t/synthetic' },
  },
};

function fixture() {
  const claims = createInputClaims({
    origins: [],
    clock: {
      setTimeout: () => 1,
      clearTimeout: () => {},
    },
    ids: { id: () => 'fixture' },
  });
  const signal = new AbortController();
  const api = {
    presentationIntent: vi.fn().mockResolvedValue(intent),
    reservePresentation: vi.fn().mockResolvedValue(receipt),
    presentationStatus: vi.fn().mockResolvedValue(receipt),
  };
  const ready = vi.fn();
  const start = () => beginProtectedTap(claims, api, operation, signal.signal, ready);
  return { api, claims, ready, start, signal };
}

describe('protected tap ownership', () => {
  it('isolates one tag and recovers a lost reply by operation key', async () => {
    const { api, claims, ready, start } = fixture();
    api.reservePresentation.mockRejectedValueOnce(new Error('Lost response'));
    expect(claims.route(read)).toBe(false);
    const reply = start();
    await Promise.resolve();
    expect(ready).toHaveBeenCalledOnce();
    expect(claims.route({ method: 'camera', code: 'pass' })).toBe(true);
    expect(claims.route(read)).toBe(true);
    expect(claims.route(read)).toBe(true);
    expect(await reply).toEqual(receipt);
    expect(api.reservePresentation).toHaveBeenCalledOnce();
    expect(api.presentationStatus).toHaveBeenCalledWith(
      operation.idempotencyKey,
      expect.anything(),
    );
    expect(claims.route(read)).toBe(true);
    expect(claims.held()).toBe(false);
  });
  it('discards reads before the signed intent and cancels capture on device switch', async () => {
    const { api, claims, start } = fixture();
    const reply = start();
    expect(claims.route(read)).toBe(true);
    claims.reset();
    await expect(reply).rejects.toThrow('cancelled');
    expect(api.reservePresentation).not.toHaveBeenCalled();
    expect(claims.held()).toBe(false);
  });
  it('does not resend after aborting an in-flight read', async () => {
    const { api, claims, start, signal } = fixture();
    api.reservePresentation.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          signal.signal.addEventListener('abort', () => reject(new Error('aborted')));
        }),
    );
    const reply = start();
    await Promise.resolve();
    expect(claims.route(read)).toBe(true);
    signal.abort();
    await expect(reply).rejects.toThrow('cancelled');
    expect(api.presentationStatus).not.toHaveBeenCalled();
    expect(claims.held()).toBe(false);
  });
});
