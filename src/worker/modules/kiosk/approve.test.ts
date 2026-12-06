import { beforeEach, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { KioskViewSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { first } from '../../platform/db.ts';
import { AppError } from '../../platform/errors.ts';
import { scannerActor } from '../scan/actor.ts';
import { type FlowKit, flowKit } from '../scan/badge-flow-test-fixtures.ts';
import { seedRolling } from '../scan/rolling-test-fixtures.ts';
import { codeOf, key } from '../scan/test-kit.ts';
import { redeemApproval } from './approve.ts';
import { kioskSettings } from './lookup-test-fixtures.ts';

let f: FlowKit;
beforeEach(async () => {
  f = await flowKit();
  await setLimit(f.db, f.kit.org.id, 'scanning.selfCheckIn', 1);
});

const kiosk = async (staffSignIn = true) => {
  const s = await f.kit.scanner({
    mode: 'live',
    eventId: f.event.id,
    deviceRole: 'kiosk',
    templateIds: [f.templateId],
    settings: { staffSignIn, kiosk: kioskSettings() },
  });
  return { id: s.id, headers: s.headers };
};
const view = async (res: Response) => KioskViewSchema.parse(await res.json());
const scan = (k: Awaited<ReturnType<typeof kiosk>>, code: string, approves?: string) =>
  f.post(k, '', {
    code,
    method: 'camera',
    scanId: key(),
    ...(approves ? { approves } : {}),
  });

/** A guest scans twice: the second is refused as already done. `scanId` names that refusal. */
async function refused(k: Awaited<ReturnType<typeof kiosk>>) {
  const pass = await f.kit.scanPass(f.templateId);
  const code = codeOf(pass).code;
  await scan(k, code);
  f.kit.clock.advance(1000);
  const scanId = key();
  const res = await f.post(k, '', { code, method: 'camera', scanId });
  return { res, scanId };
}

const approvedAdmits = () =>
  f.countOf(
    'audit_log',
    "action = 'scan.kiosk.admit' AND detail LIKE '%badge_approval%' AND org_id = ?",
    [f.kit.org.id],
  );

describe('badge approval on a kiosk', () => {
  it('Low: a read asks for the PIN, the PIN gives the sheet, the tap spends the grant once', async () => {
    await f.policy('low');
    const { read, staffId } = await f.person('482913');
    const k = await kiosk();
    const r = await refused(k);
    expect(r.res.status).toBe(200);
    const asked = await view(await scan(k, read.code, r.scanId));
    expect(asked.screen).toBe('staff_approve');
    expect(asked.approval?.needsPin).toBe(true);
    expect(asked.approval?.guest).toBeUndefined();
    expect(asked.approval?.staff).toBeUndefined();
    const sheet = await view(
      await f.post(k, '/kiosk/approve/pin', { grant: asked.approval?.grant, pin: '482913' }),
    );
    expect(sheet.approval?.guest?.reason).toBe('already_done');
    expect(sheet.approval?.staff?.name).toBeTruthy();
    const body = { grant: sheet.approval?.grant };
    const tap = await f.post(k, '/kiosk/approve', body);
    expect((await view(tap)).screen).toBe('welcome');
    expect(await approvedAdmits()).toBe(1);
    const again = await f.post(k, '/kiosk/approve', body);
    expect([again.status, (await f.body<{ code: string }>(again)).code]).toEqual([
      400,
      'BADGE_CHALLENGE_INVALID',
    ]);
    // the kiosk itself stays unbound
    const row = await first<{ staff_id: string | null }>(
      f.db,
      'SELECT staff_id FROM scanners WHERE id = ?',
      [k.id],
    );
    expect(row?.staff_id).toBeNull();
    expect(staffId).toBeTruthy();
  });

  it('a stale refusal answers see-desk with a note and no data', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    const out = await view(await scan(k, read.code, key()));
    expect(out).toEqual({ screen: 'see_desk', staffNote: 'not_accepted' });
  });

  it('a guest pass with `approves` still scans as a guest', async () => {
    const k = await kiosk();
    const r = await refused(k);
    const pass = await f.kit.scanPass(f.templateId);
    const out = await view(await scan(k, codeOf(pass).code, r.scanId));
    expect(out.approval).toBeUndefined();
    expect(out.staffNote).toBeUndefined();
  });

  it('a wrong PIN does not give a sheet', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    const r = await refused(k);
    const asked = await view(await scan(k, read.code, r.scanId));
    const res = await f.post(k, '/kiosk/approve/pin', {
      grant: asked.approval?.grant,
      pin: '000000',
    });
    expect(res.status).toBeGreaterThanOrEqual(400);
  });

  it('Medium: a rolling badge read alone gives the sheet and the tap admits once', async () => {
    await f.policy('medium');
    const { pass } = await f.linked();
    const code = await (await seedRolling(f.kit, pass)).code('G');
    const k = await kiosk();
    const r = await refused(k);
    const sheet = await view(await scan(k, code, r.scanId));
    expect(sheet.approval?.needsPin).toBeUndefined();
    expect(sheet.approval?.guest?.reason).toBe('already_done');
    const body = { grant: sheet.approval?.grant };
    expect((await view(await f.post(k, '/kiosk/approve', body))).screen).toBe('welcome');
    expect((await f.post(k, '/kiosk/approve', body)).status).toBe(400);
    expect(await approvedAdmits()).toBe(1);
  });

  it('a bearer terminal is refused at the tap and admits nothing', async () => {
    await f.policy('medium');
    const { pass } = await f.linked();
    const code = await (await seedRolling(f.kit, pass)).code('G');
    const k = await kiosk();
    const r = await refused(k);
    const sheet = await view(await scan(k, code, r.scanId));
    const row = await f.scannerRow(k);
    const actor = scannerActor(f.kit.ctx, row, 'live', 'bearer', { event: null, templateIds: [] });
    const error = await redeemApproval(f.kit.ctx, actor, {
      grant: sheet.approval?.grant ?? '',
    }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe('BADGE_CHALLENGE_INVALID');
    expect(await approvedAdmits()).toBe(0);
  });

  it('a PIN made under an older MAC root is rewritten on the PIN step', async () => {
    await f.policy('low');
    const { read, staffId } = await f.person();
    const old = await f.setPin(staffId, '482913', 1);
    const k = await kiosk();
    const r = await refused(k);
    const asked = await view(await scan(k, read.code, r.scanId));
    const env = f.kit.env as unknown as Record<string, string | undefined>;
    const before = { v: env.MAC_KEY_VERSION, p: env.MAC_KEY_VERSION_PREVIOUS };
    env.KEK_V2 = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
    env.MAC_KEY_VERSION = '2';
    env.MAC_KEY_VERSION_PREVIOUS = '1';
    try {
      const res = await f.post(k, '/kiosk/approve/pin', {
        grant: asked.approval?.grant,
        pin: '482913',
      });
      expect(res.status).toBe(200);
      const row = await first<{ hash: string; v: number }>(
        f.db,
        'SELECT badge_pin_hash AS hash, badge_pin_mac_version AS v FROM scan_staff WHERE id = ?',
        [staffId],
      );
      expect(row?.v).toBe(2);
      expect(row?.hash).not.toBe(old);
    } finally {
      env.KEK_V2 = undefined;
      env.MAC_KEY_VERSION = before.v;
      env.MAC_KEY_VERSION_PREVIOUS = before.p;
    }
  });
});
