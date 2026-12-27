import { vi } from 'vitest';
import type { ScanHelpRequest } from '../../../shared/contracts/scan-help.ts';
import { createHelpStore } from './help-store.ts';

export const req = (o: Partial<ScanHelpRequest> = {}): ScanHelpRequest => ({
  id: 'h1',
  sessionId: 's1',
  zoneId: null,
  requesterScannerId: 'sc1',
  requesterStaffId: null,
  requesterRole: null,
  requesterClass: 'scan',
  kind: 'approval',
  topic: 'act',
  needs: 'manager',
  requestHash: null,
  passId: null,
  scanId: null,
  reasonCode: null,
  actionId: null,
  amount: null,
  max: null,
  state: 'open',
  level: 'normal',
  raisedAt: 1000,
  expiresAt: 100_000,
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
  ...o,
});

export function setup() {
  let now = 2000;
  let keys = 0;
  const api = {
    act: vi.fn(async () => ({ kind: 'ok' }) as never),
    undo: vi.fn(async () => ({ kind: 'ok' }) as never),
    raiseHelp: vi.fn(async (_body?: { idempotencyKey: string }) => ({
      request: req(),
      responders: 2,
    })),
    exchangeProfileReferral: vi.fn(
      async (_body?: { dispatchRef: string; idempotencyKey: string }) => ({
        request: req({ kind: 'help', topic: 'scanner_help' }),
        responders: 1,
        reachable: true,
      }),
    ),
    cancelProfileReferral: vi.fn(async (_body?: { dispatchRef: string }) => ({
      cancelled: true as const,
    })),
    listHelp: vi.fn(async () => ({ items: [] as ScanHelpRequest[], nextCursor: null })),
    helpDetail: vi.fn(async () => ({
      request: req(),
      card: { holder: null, passLabel: null, photoUrl: null },
    })),
    claimHelp: vi.fn(async () => req({ state: 'claimed', version: 1 })),
    releaseHelp: vi.fn(async () => req()),
    resolveHelp: vi.fn(async () => req({ state: 'approved', version: 2 })),
    cancelHelp: vi.fn(async () => req({ state: 'cancelled', version: 1 })),
    addHelpNote: vi.fn(async () => ({}) as never),
    approvalReceipts: vi.fn(async () => ({ items: [] as never[] })),
  };
  const onRing = vi.fn();
  const onRedeemed = vi.fn();
  const stepUp = vi.fn(async () => null as never);
  const store = createHelpStore({
    api,
    stepUp,
    now: () => now,
    newKey: () => `k${++keys}`,
    onRing,
    onRedeemed,
  });
  return { api, store, stepUp, onRing, onRedeemed, tick: (ms: number) => (now += ms) };
}

export const act = {
  idempotencyKey: '01900000-0000-7000-8000-000000000001',
  input: { code: 'A', method: 'camera' as const },
  clientTs: 1,
  actionId: 'auto',
};
export const flush = () => new Promise((r) => setTimeout(r, 0));
