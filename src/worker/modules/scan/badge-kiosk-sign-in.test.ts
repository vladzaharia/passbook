import { beforeAll, describe, expect, it } from 'vitest';
import { setLimit } from '../../../../test/helpers/index.ts';
import { KioskStaffSessionSchema } from '../../../shared/contracts/scan-kiosk.ts';
import { first, run } from '../../platform/db.ts';
import { kioskSettings } from '../kiosk/lookup-test-fixtures.ts';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { KIOSK_BADGE_READ_HOURLY_CAP } from './kiosk-badge-budget.ts';
import { KIOSK_PIN_HOURLY_CAP } from './staff-pin-only.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
  await setLimit(f.db, f.kit.org.id, 'scanning.selfCheckIn', 1);
});

const kiosk = async () => {
  const s = await f.kit.scanner({
    mode: 'live',
    eventId: f.event.id,
    deviceRole: 'kiosk',
    settings: { staffSignIn: true, kiosk: kioskSettings() },
  });
  return { id: s.id, headers: s.headers };
};
const sum = async (key: string) =>
  (
    await first<{ n: number | null }>(
      f.db,
      'SELECT SUM(count) AS n FROM counters WHERE key = ? AND window_start > 0',
      [key],
    )
  )?.n ?? 0;
/** Badge reads that stayed counted, and PIN-step slots that stayed counted. */
const spent = (id: string) => sum(`scan:badgeread:h:${id}`);
const pinSpent = (id: string) => sum(`scan:pinonly:h:kiosk:${id}`);
const code = async (res: Response) => (await f.body<{ code: string }>(res)).code;

describe('badge sign-in on a kiosk', () => {
  it('binds the badge person under the kiosk limits and answers with the kiosk view', async () => {
    await f.policy('low');
    const { read, staffId } = await f.person('482913');
    const k = await kiosk();
    const asked = await f.badge(k, read);
    expect(asked.status).toBe(401);
    const res = await f.badgePin(
      k,
      (await f.body<{ challenge: string }>(asked)).challenge,
      '482913',
    );
    expect(res.status).toBe(200);
    const body = await f.body(res);
    // strict: only who is in and when it ends, never the session or workspace
    const view = KioskStaffSessionSchema.parse(body);
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'staff']);
    expect(view.staff?.role).toBe('manager');
    expect(view.expiresAt).toBe(f.kit.clock.now() + 60_000);
    const row = await f.bound(k);
    expect([row.staff_id, row.staff_via]).toEqual([staffId, 'badge']);
    // a sign-in spends nothing of the wrong-attempt budget
    expect(await spent(k.id)).toBe(0);
    expect(await pinSpent(k.id)).toBe(0);
    // idle: 60 s with no staff action ends it
    f.kit.clock.advance(61_000);
    const after = await f.body<{ code: string }>(
      await f.post(k, '/kiosk/staff/lookup', { q: 'an' }),
    );
    expect(after.code).toBe('STAFF_REQUIRED');
  });

  it('counts a revoked badge against the kiosk budget and refuses it', async () => {
    await f.policy('low');
    const { read, staffId } = await f.person();
    await run(
      f.db,
      "UPDATE scan_staff_badges SET ended_at = ?, end_cause = 'unlinked' WHERE staff_id = ?",
      [f.kit.clock.now(), staffId],
    );
    const k = await kiosk();
    const res = await f.badge(k, read);
    expect([res.status, (await f.body<{ code: string }>(res)).code]).toEqual([
      403,
      'BADGE_NOT_ACCEPTED',
    ]);
    expect((await f.bound(k)).staff_id).toBeNull();
    expect(await spent(k.id)).toBe(1);
  });

  it('counts a person disabled since the link, and an unknown code', async () => {
    await f.policy('low');
    const { read, staffId } = await f.person();
    await run(f.db, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      f.kit.clock.now(),
      staffId,
    ]);
    const k = await kiosk();
    expect((await f.badge(k, read)).status).toBe(403);
    expect((await f.badge(k, { code: 'ZZZZ-NOPE', method: 'camera' })).status).toBe(403);
    expect(await spent(k.id)).toBe(2);
  });

  it('locks the kiosk once its budget is spent, before any badge is read', async () => {
    await f.policy('low');
    const { read } = await f.person();
    const k = await kiosk();
    for (let i = 0; i < KIOSK_BADGE_READ_HOURLY_CAP; i++)
      await f.badge(k, { code: `ZZZZ-NOPE-${i}`, method: 'camera' });
    const res = await f.badge(k, read);
    expect([res.status, (await f.body<{ code: string }>(res)).code]).toEqual([
      429,
      'KIOSK_PIN_LOCKED',
    ]);
    expect((await f.bound(k)).staff_id).toBeNull();
  });

  it('asks a kiosk for the personal PIN where the level needs it, then answers with the kiosk view', async () => {
    await f.policy('high');
    const { read, staffId } = await f.person('482913');
    const k = await kiosk();
    const asked = await f.badge(k, read);
    expect(asked.status).toBe(401);
    const { challenge } = await f.body<{ challenge: string }>(asked);
    const res = await f.badgePin(k, challenge, '482913');
    expect(res.status).toBe(200);
    const body = await f.body(res);
    expect(Object.keys(body).sort()).toEqual(['expiresAt', 'staff']);
    expect(KioskStaffSessionSchema.parse(body).staff).not.toBeNull();
    expect((await f.bound(k)).staff_id).toBe(staffId);
  });

  it('signs in on a paused kiosk, as the PIN route does', async () => {
    await f.policy('low');
    const { read } = await f.person('482913');
    const k = await kiosk();
    await run(f.db, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [f.kit.clock.now(), k.id]);
    const asked = await f.badge(k, read);
    expect(asked.status).toBe(401);
    const { challenge } = await f.body<{ challenge: string }>(asked);
    expect((await f.badgePin(k, challenge, '482913')).status).toBe(200);
  });

  it('refuses a customer-screen device', async () => {
    await f.policy('low');
    const { read } = await f.person();
    const d = await f.device({ deviceRole: 'customer' });
    const res = await f.badge(d, read);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect((await f.bound(d)).staff_id).toBeNull();
  });

  it('holds a kiosk to Medium under a Low policy: a static badge asks for the PIN, never a session', async () => {
    await f.policy('low');
    const withPin = await f.person('482913');
    const noPin = await f.person();
    const k = await kiosk();
    expect((await f.badge(k, withPin.read)).status).toBe(401);
    expect([(await f.badge(k, noPin.read)).status]).toEqual([403]);
    expect((await f.bound(k)).staff_id).toBeNull();
    // a staff device is unchanged under Low
    const d = await f.device();
    expect((await f.badge(d, noPin.read)).status).toBe(200);
  });

  it('counts wrong badge PINs on the kiosk budget and locks it', async () => {
    await f.policy('high');
    const a = await f.person('482913');
    const b = await f.person('591734');
    const k = await kiosk();
    const wrong = async (p: typeof a) => {
      const asked = await f.badge(k, p.read);
      const { challenge } = await f.body<{ challenge: string }>(asked);
      return f.badgePin(k, challenge, '000000');
    };
    for (let i = 0; i < KIOSK_PIN_HOURLY_CAP; i++) {
      expect((await wrong(i % 2 ? a : b)).status).toBe(400);
      f.kit.clock.advance(1_000);
    }
    expect(await pinSpent(k.id)).toBe(KIOSK_PIN_HOURLY_CAP);
    const asked = await f.badge(k, a.read);
    const { challenge } = await f.body<{ challenge: string }>(asked);
    const res = await f.badgePin(k, challenge, '482913');
    expect([res.status, await code(res)]).toEqual([429, 'KIOSK_PIN_LOCKED']);
    expect((await f.bound(k)).staff_id).toBeNull();
  });

  it('keeps junk reads off the PIN budgets, in an org of more than 100 staff', async () => {
    await f.policy('high');
    for (let i = 0; i < 101; i++) await f.kit.staff('desk');
    const { read } = await f.person('482913');
    const a = await kiosk();
    const b = await kiosk();
    for (let i = 0; i < KIOSK_BADGE_READ_HOURLY_CAP; i++)
      await f.badge(a, { code: `ZZZZ-NOPE-${i}`, method: 'camera' });
    expect(await pinSpent(a.id)).toBe(0);
    // reads lock at kiosk a only
    expect(await code(await f.badge(a, read))).toBe('KIOSK_PIN_LOCKED');
    expect((await f.badge(b, read)).status).toBe(401);
    // the PIN step at kiosk a is not locked by reads: its own budget is untouched
    expect(await pinSpent(a.id)).toBe(0);
  });
});
