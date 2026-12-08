import { describe, expect, it, vi } from 'vitest';
import { createScanApi } from '../api/scan-api.ts';
import { createKioskApi } from './api.ts';

const conflict = (code: string) =>
  new Response(JSON.stringify({ type: 'about:blank', title: 'Conflict', status: 409, code }), {
    status: 409,
    headers: { 'content-type': 'application/problem+json' },
  });

function setup(code: string) {
  const fetchFn = vi.fn(async () => conflict(code));
  const sleep = vi.fn(async () => undefined);
  const refreshConfig = vi.fn(async () => undefined);
  const scan = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => undefined,
    sleep,
    refreshConfig,
  });
  return { api: createKioskApi(scan), fetchFn, refreshConfig };
}

describe('the kiosk client resends nothing that spends a guess or a handle', () => {
  for (const code of ['SCAN_IN_PROGRESS', 'SCAN_CONFIG_CHANGED']) {
    it(`a ${code} on lookup, code and confirm is sent once`, async () => {
      const { api, fetchFn } = setup(code);
      await expect(api.lookup({ kind: 'email', value: 'a@b.co' })).rejects.toThrow();
      await expect(api.code({ code: 'H6K34V5J' })).rejects.toThrow();
      await expect(api.confirm({ handles: ['h1'] })).rejects.toThrow();
      expect(fetchFn).toHaveBeenCalledTimes(3);
    });
  }

  it('a pass scan keeps its one retry under the same key', async () => {
    const { api, fetchFn } = setup('SCAN_IN_PROGRESS');
    await expect(api.scan({ code: 'P1', method: 'camera', scanId: 's1' })).rejects.toThrow();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });
});
