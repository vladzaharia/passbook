import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { createApp } from '../../app.ts';
import { first, run } from '../../platform/db.ts';
import { pairKiosk } from '../kiosk/lookup-test-fixtures.ts';
import type { ScanActor } from './actor.ts';
import { createScannerStore } from './auth-store.ts';
import { resetGuardCache } from './guard-cache.ts';
import { kioskRole } from './guard-kiosk.ts';
import { signInWithBadgePin } from './staff-badge-pin-sign-in.ts';
import { signInWithBadge } from './staff-badge-sign-in.ts';
import { stepUpLive } from './staff-binding.ts';
import { stepUp } from './staff-step-up.ts';
import { markGuestRoute, nextStamping } from './step-gestures.ts';
import { ORIGIN, type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
let app: ReturnType<typeof createApp>;
let templateId: string;

beforeEach(async () => {
  resetGuardCache();
  kit = await setupScanKit();
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  templateId = await kit.scanTemplate('Gym', {
    actions: [{ id: 'enter', label: 'Check in', kind: 'check_in' }],
  });
});

const GUEST_BODY = { kind: 'email', value: 'a@example.com' };
const send = (method: string, path: string, headers: Record<string, string>, body?: unknown) =>
  app.request(
    `${ORIGIN}/api/v1/scan${path}`,
    {
      method,
      headers: { ...headers, 'content-type': 'application/json' },
      ...(method === 'GET' ? {} : { body: JSON.stringify(body ?? GUEST_BODY) }),
    },
    kit.env,
  );
const codeOf = async (res: Response) =>
  ((await res.json().catch(() => ({}))) as { code?: string }).code;

/** A kiosk with a manager signed in and a live step-up on the row, as a staff menu would leave it. */
async function kioskWithStepUp() {
  const staff = await kit.staff('manager');
  const k = await pairKiosk(
    kit,
    templateId,
    {},
    { staffId: staff.id, settings: { staffSignIn: true } },
  );
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    `UPDATE scanners SET staff_since = ?1, staff_seen_at = ?1, staff_via = 'pin', staff_level = 'medium',
       staff_step_level = 'high', staff_step_seen_at = ?1 WHERE id = ?2`,
    [now, k.id],
  );
  return k;
}
async function stamps(id: string) {
  const row = await first<{ staff_seen_at: number; staff_step_seen_at: number }>(
    kit.env.DB,
    'SELECT staff_seen_at, staff_step_seen_at FROM scanners WHERE id = ?',
    [id],
  );
  if (!row) throw new Error('no scanner row');
  return row;
}

describe('a kiosk and the badge sign-in and step-up', () => {
  it('guest calls and the heartbeat leave the staff and step-up clocks alone', async () => {
    const k = await kioskWithStepUp();
    const before = await stamps(k.id);
    // Past the 10 s kiosk touch and the 60 s step stamp, so only the guest flag keeps the clocks still.
    kit.clock.advance(60_000);
    for (const [method, path] of [
      ['POST', '/kiosk/lookup'],
      ['POST', '/kiosk/heartbeat'],
      ['GET', '/kiosk/config'],
    ] as const)
      await send(method, path, k.headers);
    expect(await stamps(k.id)).toEqual(before);
  });

  it('control: the same request on a staff device past the same interval does stamp', async () => {
    const staff = await kit.staff('manager');
    const d = await kit.scanner({
      templateIds: [templateId],
      staffId: staff.id,
      settings: { staffSignIn: true },
    });
    const now = kit.clock.now();
    await run(
      kit.env.DB,
      `UPDATE scanners SET staff_since = ?1, staff_seen_at = ?1, staff_via = 'pin', staff_level = 'medium',
         staff_step_level = 'high', staff_step_seen_at = ?1 WHERE id = ?2`,
      [now, d.id],
    );
    kit.clock.advance(60_000);
    expect((await send('POST', '/lookup', d.headers, { q: 'example' })).status).toBe(200);
    expect((await stamps(d.id))?.staff_step_seen_at).toBeGreaterThan(now);
  });

  it('ends a step-up after the kiosk idle, though the badge step-up idle is longer', () => {
    const row = (deviceRole: string) =>
      ({
        deviceRole,
        staffStepLevel: 'high',
        staffStepSeenAt: 1_000,
        staffSince: 1_000,
        staffUntil: null,
      }) as never;
    const now = 1_000 + 61_000;
    expect(stepUpLive(row('kiosk'), now)).toBe(false);
    expect(stepUpLive(row('scan'), now)).toBe(true);
  });

  it('skips the step-up stamp on the guest route flag, not on the binding', async () => {
    const k = await kioskWithStepUp();
    const row = await first<{ staff_id: string; staff_since: number }>(
      kit.env.DB,
      'SELECT staff_id, staff_since FROM scanners WHERE id = ?',
      [k.id],
    );
    const scanner = {
      id: k.id,
      staffId: row?.staff_id,
      staffSince: row?.staff_since,
      staffStepLevel: 'high',
    } as never;
    const ctx = { env: kit.env, clock: kit.clock } as never;
    const before = (await stamps(k.id))?.staff_step_seen_at;
    kit.clock.advance(120_000);
    const flagged = { req: { method: 'POST', path: '/api/v1/scan/lookup' }, res: { status: 200 } };
    markGuestRoute(flagged);
    await nextStamping(flagged, async () => {}, ctx, scanner);
    expect((await stamps(k.id))?.staff_step_seen_at).toBe(before);
    // The same request unflagged is a gesture and does stamp, so the skip above is the flag's.
    const plain = { req: flagged.req, res: { status: 200 } };
    await nextStamping(plain, async () => {}, ctx, scanner);
    expect((await stamps(k.id))?.staff_step_seen_at).toBe(kit.clock.now());
  });

  it('gives a kiosk guest act no level from a signed-in manager', () => {
    const actor = {
      staff: { level: 'high', role: 'manager' },
      role: 'manager',
      terminal: false,
    } as unknown as ScanActor;
    kioskRole(actor, { guestOnly: true, staffOnly: false });
    expect([actor.staff, actor.role]).toEqual([null, null]);
  });

  it('refuses a paused kiosk on a cache hit even with a live step-up', async () => {
    const k = await kioskWithStepUp();
    expect((await send('POST', '/kiosk/lookup', k.headers)).status).toBe(200);
    await run(kit.env.DB, 'UPDATE scanners SET paused_at = ? WHERE id = ?', [
      kit.clock.now(),
      k.id,
    ]);
    const res = await send('POST', '/kiosk/lookup', k.headers);
    expect([res.status, await codeOf(res)]).toEqual([409, 'KIOSK_PAUSED']);
  });

  it('keeps the badge and step-up routes off the allow-list', async () => {
    const k = await kioskWithStepUp();
    for (const path of ['/staff/badge', '/staff/badge/pin', '/staff/step-up']) {
      const res = await send('POST', path, k.headers);
      expect([res.status, await codeOf(res)]).toEqual([403, 'KIOSK_NOT_ALLOWED']);
    }
  });

  it('refuses a kiosk in the services themselves', async () => {
    const actor = { scanner: { deviceRole: 'kiosk' } } as unknown as ScanActor;
    const ctx = {} as never;
    for (const call of [
      () => signInWithBadge(ctx, actor, {}),
      () => signInWithBadgePin(ctx, actor, { challenge: 'x', pin: '1' }),
      () => stepUp(ctx, actor, {} as never),
    ])
      await expect(call()).rejects.toMatchObject({ code: 'KIOSK_NOT_ALLOWED' });
  });
});
