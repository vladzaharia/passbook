import { describe, expect, it, vi } from 'vitest';
import { createQueueStore } from '../offline/queue-store.ts';
import { createMemoryKeyValue } from '../offline/wipe.ts';
import { createScanApi, ScanApiError } from './scan-api.ts';

const FRAGMENT = 'K7M2Q9XPR4TWH6VC';
const CARD = `https://passbook.mobile/account/badges/setup?badge=b1#${FRAGMENT}`;

function setup() {
  const fetchFn = vi.fn(async () => new Response('{}', { status: 200 }));
  const api = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
  });
  return { api, fetchFn };
}
const body = (code: string) => ({
  idempotencyKey: '01900000-0000-7000-8000-000000000001',
  input: { code, method: 'manual' as const },
  clientTs: 1,
});

describe('setup card URL at the API', () => {
  it.each([
    CARD,
    `https://passbook.mobile/account/badges/setup/#${FRAGMENT}`,
    'passbook.mobile/account/badges/setup',
    'https%3A%2F%2Fpassbook.mobile%2Faccount%2Fbadges%2Fsetup',
    'accountbadgessetup',
  ])('resolve, act and lookup refuse %s without a request', async (text) => {
    const { api, fetchFn } = setup();
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    await expect(api.resolve(body(text))).rejects.toBeInstanceOf(ScanApiError);
    await expect(api.act({ ...body(text), actionId: 'auto' })).rejects.toMatchObject({
      status: 404,
    });
    await expect(api.lookup({ q: text })).rejects.toBeInstanceOf(ScanApiError);
    expect(fetchFn).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalled();
    log.mockRestore();
  });

  it('a normal pass link still goes out', async () => {
    const { api, fetchFn } = setup();
    await api.resolve(body('ABC123')).catch(() => {});
    expect(fetchFn).toHaveBeenCalledOnce();
  });

  it('the offline queue never stores the setup URL, and keeps an ordinary code', async () => {
    const queue = createQueueStore(createMemoryKeyValue(), 'memory');
    const row = { scannerId: 's', method: 'manual', clientTs: 1, door: 'unverified' } as const;
    await queue.add({ ...row, key: 'k1', code: CARD });
    await queue.add({ ...row, key: 'k2', code: 'ABC123' });
    expect((await queue.all()).map((r) => r.key)).toEqual(['k2']);
  });
});
