import { expect, it, vi } from 'vitest';
import { makeEnv } from '../../../../test/helpers/index.ts';
import { Binds } from '../../platform/authority-principal.ts';
import { first } from '../../platform/db.ts';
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
  expect(proof.checks.map((check) => check.reason)).toEqual(['actor', 'staff', 'stale']);
  expect(proof.checks.slice(1)).toEqual(proof.bindingChecks);
  const staff = proof.bindingChecks[0];
  if (!staff) throw new Error('Missing staff proof.');
  const bindings = new Binds();
  const condition = staff.ok(bindings, 'org_mode');
  const { DB } = await makeEnv();
  // The named staff row and the active kiosk badge must both match in the same check.
  // D1 binds numbers as reals. Match the scanners table’s integer affinity before JSON encoding.
  async function evaluate(
    over: Partial<{
      role: string;
      disabled: number;
      auth: number;
      credential: number;
      since: number;
      pin: string;
      org: string;
    }> = {},
  ) {
    const row = await first<{ ok: number }>(
      DB,
      `WITH scan_staff(org_id,id,role,disabled_at,auth_epoch) AS (VALUES (?,'manager',?,?,?)),
            scanners(org_id,mode,id,staff_id,device_role,staff_via,staff_pin_kind,staff_since,
              staff_auth_epoch,staff_badge_id,staff_badge_credential_generation,staff_badge_lifecycle_generation)
              AS (VALUES ('org','test','kiosk','manager','kiosk','badge',?,CAST(? AS INTEGER),5,'badge',CAST(? AS INTEGER),7))
       SELECT (${condition}) AS ok FROM (SELECT 'org' AS org_id,'test' AS mode) a`,
      [
        over.org ?? 'org',
        over.role ?? 'manager',
        over.disabled ?? null,
        over.auth ?? 5,
        over.pin ?? 'personal',
        over.since ?? 50,
        over.credential ?? 6,
        ...bindings.params,
      ],
    );
    return row?.ok;
  }
  expect(await evaluate()).toBe(1);
  for (const changed of [
    { role: 'desk' },
    { disabled: 1 },
    { auth: 6 },
    { credential: 7 },
    { since: 51 },
    { pin: 'team' },
    { org: 'other' },
  ])
    expect(await evaluate(changed)).toBe(0);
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
