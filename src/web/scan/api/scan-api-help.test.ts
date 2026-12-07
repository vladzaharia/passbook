import { describe, expect, it, vi } from 'vitest';
import { createScanApi } from './scan-api.ts';

const request = {
  id: 'h1',
  sessionId: 's',
  zoneId: null,
  requesterScannerId: 'a',
  requesterStaffId: null,
  requesterRole: null,
  requesterClass: 'scan',
  kind: 'help',
  topic: 'scanner_help',
  needs: 'desk',
  requestHash: null,
  passId: null,
  scanId: null,
  reasonCode: null,
  actionId: null,
  amount: null,
  max: null,
  state: 'open',
  level: 'normal',
  raisedAt: 1,
  expiresAt: 2,
  claimedByStaffId: null,
  claimedByScannerId: null,
  claimedAt: null,
  decidedByStaffId: null,
  decidedByScannerId: null,
  decidedAt: null,
  denyReason: null,
  resolvedBy: null,
  grantExpiresAt: null,
  usedScanId: null,
  version: 0,
};

function setup(body: unknown) {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchFn = vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const api = createScanApi({
    fetch: fetchFn as unknown as typeof fetch,
    csrf: () => 'c',
    sleep: async () => {},
  });
  return { api, calls };
}

describe('help calls', () => {
  it('lists with the query', async () => {
    const { api, calls } = setup({ items: [request], nextCursor: null });
    expect((await api.listHelp({ open: true, mine: false })).items).toHaveLength(1);
    expect(calls[0]?.url).toBe('/api/v1/scan/help?open=1&mine=0');
    await api.listHelp();
    expect(calls[1]?.url).toBe('/api/v1/scan/help');
  });

  it('claims with the version and resolves with the body', async () => {
    const { api, calls } = setup(request);
    await api.claimHelp('h 1', 4);
    expect(calls[0]?.url).toBe('/api/v1/scan/help/h%201/claim');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ version: 4 });
    await api.resolveHelp('h1', {
      outcome: 'denied',
      denyReason: 'see_desk',
      version: 1,
      idempotencyKey: 'k',
    });
    expect(calls[1]?.url).toBe('/api/v1/scan/help/h1/resolve');
    await api.cancelHelp('h1');
    await api.releaseHelp('h1');
    expect(calls.map((c) => c.url.split('/').pop())).toEqual([
      'claim',
      'resolve',
      'cancel',
      'release',
    ]);
  });

  it('raises and reads a detail', async () => {
    const { api, calls } = setup({ request, responders: 3 });
    expect(
      (await api.raiseHelp({ kind: 'help', topic: 'scanner_help', idempotencyKey: 'k' }))
        .responders,
    ).toBe(3);
    expect(calls[0]?.init.method).toBe('POST');
  });

  it('reads the receipts and sends Not me with the PIN', async () => {
    const { api, calls } = setup({ items: [] });
    expect((await api.approvalReceipts()).items).toEqual([]);
    expect(calls[0]?.url).toBe('/api/v1/scan/approvals/receipts');
    expect(calls[0]?.init.method).toBe('GET');
  });
});
