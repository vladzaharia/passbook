import { beforeEach, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { BADGE_LIMITS } from '../../../shared/contracts/scan-badges.ts';
import { LAST_REFUSAL_FRESH_MS } from '../../../shared/kiosk-refusal.ts';
import { all, first, run } from '../../platform/db.ts';
import { type FlowKit, flowKit } from '../scan/badge-flow-test-fixtures.ts';
import { seedRolling } from '../scan/rolling-test-fixtures.ts';
import { key } from '../scan/test-kit.ts';
import { approveHelpers } from './approve-test-fixtures.ts';
import { atCommit } from './staff-menu-test-fixtures.ts';

let f: FlowKit;
beforeEach(async () => {
  f = await flowKit();
  await setLimit(f.db, f.kit.org.id, 'scanning.selfCheckIn', 1);
});
const { kiosk, view, scan, refused, approvedAdmits } = approveHelpers(() => f);

/** A Low person's read, the PIN and the sheet: the grant a tap redeems. */
async function sheetFor(k: Awaited<ReturnType<typeof kiosk>>, pin = '482913') {
  const { read } = await f.person(pin);
  const r = await refused(k);
  const asked = await view(await scan(k, read.code, r.scanId));
  const sheet = await view(
    await f.post(k, '/kiosk/approve/pin', { grant: asked.approval?.grant, pin }),
  );
  return { asked, sheet, scanId: r.scanId, read };
}

describe('badge approval rules', () => {
  it('a refusal older than 120 s is gone', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    const r = await refused(k);
    f.kit.clock.advance(LAST_REFUSAL_FRESH_MS + 1000);
    expect(await view(await scan(k, read.code, r.scanId))).toEqual({
      screen: 'see_desk',
      staffNote: 'not_accepted',
    });
  });

  it('a newer scan kills the grant', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { sheet } = await sheetFor(k);
    f.kit.clock.advance(1000);
    await refused(k);
    const tap = await f.post(k, '/kiosk/approve', { grant: sheet.approval?.grant });
    expect(tap.status).toBe(400);
    expect(await approvedAdmits()).toBe(0);
  });

  it('caps the reads and the redeems', async () => {
    await f.policy('medium');
    const { pass } = await f.linked();
    const rolling = await seedRolling(f.kit, pass);
    const k = await kiosk();
    const r = await refused(k);
    for (let i = 0; i < BADGE_LIMITS.readsPerDevice; i++) await scan(k, key(), r.scanId);
    expect(await view(await scan(k, key(), r.scanId))).toEqual({
      screen: 'see_desk',
      staffNote: 'locked',
    });
    const k2 = await kiosk();
    let capped = 0;
    for (let i = 0; i < BADGE_LIMITS.kioskApprovalsPerDeviceHour + 1; i++) {
      f.kit.clock.advance(1000);
      const again = await refused(k2);
      const code = await rolling.code('G');
      const out = await view(await scan(k2, code, again.scanId));
      if (out.staffNote === 'locked') capped++;
      else await f.post(k2, '/kiosk/approve', { grant: out.approval?.grant });
    }
    expect(capped + (await approvedAdmits())).toBeGreaterThan(0);
    expect(await approvedAdmits()).toBeLessThanOrEqual(BADGE_LIMITS.kioskApprovalsPerDeviceHour);
  });

  it('two taps on one grant admit once and the budget is not spent twice', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { sheet } = await sheetFor(k);
    const body = { grant: sheet.approval?.grant };
    const [a, b] = await Promise.all([
      f.post(k, '/kiosk/approve', body),
      f.post(k, '/kiosk/approve', body),
    ]);
    const [win, lose] = a.status === 200 ? [a, b] : [b, a];
    expect(win.status).toBe(200);
    // Which stage turns the loser away depends on timing; every way is one refusal.
    expect(['BADGE_CHALLENGE_INVALID', 'SCAN_OVERRIDE_TAKEN', 'SCAN_IN_PROGRESS']).toContain(
      ((await lose.json()) as { code: string }).code,
    );
    expect(await approvedAdmits()).toBe(1);
  });

  const spent = async (grant: string | undefined) =>
    (
      await first<{ consumed_at: number | null }>(
        f.db,
        'SELECT consumed_at FROM scan_badge_challenges WHERE id = ?',
        [grant ?? ''],
      )
    )?.consumed_at;

  it('an entry-rule refusal is stored as not overridable and gets no sheet', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk(true, { checkIn: { mode: 'single' } });
    const r = await refused(k);
    expect(
      await f.countOf('scans', 'refusal_overridable = 0 AND reason = ? AND org_id = ?', [
        'already_done',
        f.kit.org.id,
      ]),
    ).toBeGreaterThan(0);
    expect((await view(await scan(k, read.code, r.scanId))).staffNote).toBe('not_accepted');
    expect(await approvedAdmits()).toBe(0);
  });

  it('a refusal that stopped being overridable is turned away with the grant unspent', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { sheet, scanId } = await sheetFor(k);
    const grant = sheet.approval?.grant;
    await run(
      f.db,
      'UPDATE scans SET refusal_overridable = 0 WHERE org_id = ? AND idempotency_key = ?',
      [f.kit.org.id, scanId],
    );
    const tap = await f.post(k, '/kiosk/approve', { grant });
    expect([tap.status, ((await tap.json()) as { code: string }).code]).toEqual([
      409,
      'KIOSK_REFUSAL_NOT_OVERRIDABLE',
    ]);
    expect(await spent(grant)).toBeNull();
    expect(await approvedAdmits()).toBe(0);
  });

  const gateState = () =>
    all(f.db, 'SELECT pass_id, last_scan_id, count FROM scan_gates ORDER BY pass_id, action_id');
  const presenceState = () =>
    all(f.db, 'SELECT pass_id, last_scan_id, state FROM scan_presence ORDER BY pass_id, scope');

  it('a grant spent by a rival before the commit admits nothing', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { sheet } = await sheetFor(k);
    const grant = sheet.approval?.grant;
    const [gatesBefore, presenceBefore] = [await gateState(), await presenceState()];
    const tap = await atCommit(
      { kit: f.kit } as Parameters<typeof atCommit>[0],
      'UPDATE scan_badge_challenges SET consumed_at',
      async (db) => {
        await run(db, 'UPDATE scan_badge_challenges SET consumed_at = 1 WHERE id = ?', [grant]);
      },
      () => f.post(k, '/kiosk/approve', { grant }),
    );
    expect(await view(tap)).toEqual({ screen: 'see_desk' });
    expect(await approvedAdmits()).toBe(0);
    expect(await gateState()).toEqual(gatesBefore);
    expect(await presenceState()).toEqual(presenceBefore);
  });

  it('a grant voided by an epoch change before the commit moves no gate and no presence', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { sheet } = await sheetFor(k);
    const grant = sheet.approval?.grant;
    const [gatesBefore, presenceBefore] = [await gateState(), await presenceState()];
    const tap = await atCommit(
      { kit: f.kit } as Parameters<typeof atCommit>[0],
      'UPDATE scan_badge_challenges SET consumed_at',
      async (db) => {
        await run(db, 'UPDATE scan_badge_challenges SET staff_auth_epoch = 999 WHERE id = ?', [
          grant,
        ]);
      },
      () => f.post(k, '/kiosk/approve', { grant }),
    );
    expect(await view(tap)).toEqual({ screen: 'see_desk' });
    expect(await spent(grant)).toBeNull();
    expect(await gateState()).toEqual(gatesBefore);
    expect(await presenceState()).toEqual(presenceBefore);
    expect(await approvedAdmits()).toBe(0);
  });

  it('a paused kiosk gives no sheet and no admit', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { sheet, read, scanId } = await sheetFor(k);
    await f.setting('scan.pinOnly', false);
    expect((await view(await scan(k, read.code, scanId))).staffNote).toBe('locked');
    const tap = await f.post(k, '/kiosk/approve', { grant: sheet.approval?.grant });
    expect(tap.status).toBe(409);
    expect(await approvedAdmits()).toBe(0);
  });

  it('a hard reason is never approvable', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    const r = await refused(k);
    await run(
      f.db,
      "UPDATE scans SET reason = 'revoked', refusal_overridable = 0 WHERE org_id = ? AND idempotency_key = ?",
      [f.kit.org.id, r.scanId],
    );
    expect((await view(await scan(k, read.code, r.scanId))).staffNote).toBe('not_accepted');
  });

  it('the sheet carries only the minimum fields', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { asked, sheet } = await sheetFor(k);
    expect(Object.keys(asked.approval ?? {}).sort()).toEqual(['expiresAt', 'grant', 'needsPin']);
    expect(Object.keys(sheet.approval ?? {}).sort()).toEqual([
      'expiresAt',
      'grant',
      'guest',
      'staff',
    ]);
    expect(Object.keys(sheet.approval?.staff ?? {})).toEqual(['name']);
    const keys = Object.keys(sheet.approval?.guest ?? {});
    for (const name of keys) expect(['name', 'passType', 'reason', 'at']).toContain(name);
    expect(sheet.approval?.guest?.passType).not.toBe('');
  });

  it('wrong PINs through the route lock the grant', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    const r = await refused(k);
    const asked = await view(await scan(k, read.code, r.scanId));
    const body = { grant: asked.approval?.grant, pin: '000000' };
    for (let i = 0; i < 3; i++) {
      const wrong = await f.post(k, '/kiosk/approve/pin', body);
      expect((await f.body<{ code: string }>(wrong)).code).toBe('PIN_INVALID');
    }
    const right = await f.post(k, '/kiosk/approve/pin', { ...body, pin: '482913' });
    expect([right.status, (await f.body<{ code: string }>(right)).code]).toEqual([
      400,
      'BADGE_CHALLENGE_INVALID',
    ]);
  });

  it('a plain Low grant cannot redeem, only the one the PIN gives', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { asked, sheet } = await sheetFor(k);
    expect((await f.post(k, '/kiosk/approve', { grant: asked.approval?.grant })).status).toBe(400);
    expect(await approvedAdmits()).toBe(0);
    expect((await f.post(k, '/kiosk/approve', { grant: sheet.approval?.grant })).status).toBe(200);
    expect(await approvedAdmits()).toBe(1);
  });

  it('staff sign-in off gives no sheet and no admit', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk(false);
    const r = await refused(k);
    expect((await view(await scan(k, read.code, r.scanId))).staffNote).toBe('locked');
    const tap = await f.post(k, '/kiosk/approve', { grant: 'x'.repeat(40) });
    expect((await f.body<{ code: string }>(tap)).code).toBe('STAFF_SIGN_IN_DISABLED');
    expect(await approvedAdmits()).toBe(0);
  });

  it('junk grants hit the limit and add a bounded number of audit rows', async () => {
    await f.policy('low');
    const k = await kiosk();
    const statuses: number[] = [];
    for (let i = 0; i < BADGE_LIMITS.readsPerDevice + 20; i++)
      statuses.push((await f.post(k, '/kiosk/approve', { grant: 'x'.repeat(40) })).status);
    expect(statuses).toContain(429);
    const rows = await f.countOf(
      'audit_log',
      "action = 'scan.kiosk.approval_refused' AND org_id = ?",
      [f.kit.org.id],
    );
    expect(rows).toBeLessThanOrEqual(BADGE_LIMITS.readsPerDevice);
  });

  it('a second refusal in the same millisecond kills the grant', async () => {
    await f.policy('low');
    const k = await kiosk();
    const { sheet } = await sheetFor(k);
    await refused(k);
    const tap = await f.post(k, '/kiosk/approve', { grant: sheet.approval?.grant });
    expect(tap.status).toBe(400);
    expect(await approvedAdmits()).toBe(0);
  });
});
