import { expect, it, vi } from 'vitest';
import type { ServiceContext } from '../../platform/service-context.ts';
import type { ScanActor } from '../scan/actor.ts';
import { setScanEpochs } from '../scan/scan-epochs.ts';
import { kioskManagerProof } from './profile-manager-proof.ts';

vi.mock('../scan/authority-checks.ts', () => ({
  scanActorChecks: () => [{ reason: 'actor', ok: () => '1' }],
}));
vi.mock('../scan/staff-binding.ts', () => ({
  badgeBindingChecks: () => [{ reason: 'stale', ok: () => '1' }],
}));
vi.mock('../scan/repo-badge-fence.ts', () => ({
  fenceOfBadge: async () => ({
    staffId: 'manager',
    staffEpoch: 5,
    passId: 'badge-pass',
    credentialGeneration: 6,
    lifecycleGeneration: 7,
  }),
}));

const ctx = { clock: { now: () => 100 } } as unknown as ServiceContext;
function actor(): ScanActor {
  const value = {
    principal: 'scanner',
    orgId: 'org',
    mode: 'test',
    role: 'manager',
    terminal: false,
    staff: { id: 'manager', role: 'manager', pinResetRequired: false },
    scanner: {
      id: 'kiosk',
      deviceRole: 'kiosk',
      staffVia: 'badge',
      staffPinKind: 'personal',
      staffBadgeId: 'badge',
      staffSince: 50,
      staffAuthEpoch: 5,
      staffBadgeCredentialGeneration: 6,
      staffBadgeLifecycleGeneration: 7,
    },
    scanningSession: { id: 'session', status: 'active' },
  } as unknown as ScanActor;
  setScanEpochs(value, {
    scanner: { id: 'kiosk', credential: 1, config: 2 },
    staff: { id: 'manager', auth: 5 },
    session: { id: 'session', config: 3 },
    events: {},
  });
  return value;
}
it('captures only a named kiosk manager with a personal-PIN badge binding', async () => {
  const proof = await kioskManagerProof(ctx, actor());
  expect(proof).toMatchObject({
    orgId: 'org',
    mode: 'test',
    role: 'manager',
    expiresAt: 60050,
    device: {
      scannerId: 'kiosk',
      sessionId: 'session',
      sessionConfigEpoch: 3,
      staffId: 'manager',
      staffAuthEpoch: 5,
      badgeId: 'badge',
      badgePassId: 'badge-pass',
      badgeCredentialGeneration: 6,
      badgeLifecycleGeneration: 7,
    },
  });
  expect(proof.checks).toHaveLength(4);
});
it('refuses public, paused, wrong-role and unqualified staff sessions', async () => {
  for (const mutate of [
    (a: ScanActor) => {
      if (a.scanner) a.scanner.staffSince = -60000;
    },
    (a: ScanActor) => {
      a.terminal = true;
    },
    (a: ScanActor) => {
      a.mode = 'live';
    },
    (a: ScanActor) => {
      if (a.scanningSession) a.scanningSession.status = 'paused';
    },
    (a: ScanActor) => {
      a.role = 'desk';
    },
    (a: ScanActor) => {
      if (a.scanner) a.scanner.staffPinKind = null;
    },
    (a: ScanActor) => {
      if (a.scanner) a.scanner.staffVia = 'pin';
    },
    (a: ScanActor) => {
      if (a.staff) a.staff.pinResetRequired = true;
    },
  ]) {
    const value = actor();
    mutate(value);
    await expect(kioskManagerProof(ctx, value)).rejects.toThrow();
  }
});
