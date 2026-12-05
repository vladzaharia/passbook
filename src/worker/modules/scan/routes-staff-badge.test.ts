import { beforeAll, describe, expect, it } from 'vitest';
import { fakeAuth } from '../../../../test/helpers/index.ts';
import { ProblemSchema } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { macKeyVersion } from '../../platform/crypto.ts';
import { first, run } from '../../platform/db.ts';
import { createScannerStore } from './auth-store.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { hashBadgePin } from './staff-pin-hash.ts';
import { ORIGIN } from './test-kit.ts';

let t: BadgeKit;
let call: (path: string, headers: Record<string, string>, body: unknown) => Promise<Response>;
let headers: Record<string, string>;
let scannerId: string;

const setting = (key: string, value: unknown) =>
  run(
    t.db,
    `INSERT INTO settings (scope, key, value, updated_at) VALUES (?, ?, ?, 1)
       ON CONFLICT (scope, key) DO UPDATE SET value = excluded.value`,
    [`org:${t.kit.org.id}`, key, JSON.stringify(value)],
  );

beforeAll(async () => {
  t = await badgeKit();
  const { kit } = t;
  const fake = fakeAuth(ORIGIN);
  fake.bindSessions(kit.env.DB, kit.clock);
  const app = createApp({
    stores: { ...fake.stores, scanners: createScannerStore(kit.env, kit.clock) },
    clock: kit.clock,
  });
  const executionCtx = {
    waitUntil: () => undefined,
    passThroughOnException: () => undefined,
  } as unknown as ExecutionContext;
  call = (path, h, body) =>
    Promise.resolve(
      app.request(
        `${ORIGIN}/api/v1/scan${path}`,
        {
          method: 'POST',
          headers: { ...h, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        },
        kit.env,
        executionCtx,
      ),
    );
  const event = await kit.event({ mode: 'live', templateIds: [t.templateId] });
  const scanner = await kit.scanner({
    mode: 'live',
    eventId: event.id,
    settings: { staffSignIn: true },
  });
  headers = scanner.headers;
  scannerId = scanner.id;
  await setting('scan.badges.enabled', true);
  await setting('scan.levels.signIn', 'low');
});

const linkedRead = async () => {
  const pass = await t.pass({ holderEmail: 'holder@example.com' });
  const staff = await t.kit.staff('manager');
  expect((await t.link(staff.id, pass.id)).ok).toBe(true);
  return { staff, read: { code: pass.scanCode ?? '', method: 'camera' } };
};

const bound = () =>
  first<{
    staff_id: string | null;
    staff_via: string | null;
    staff_level: string | null;
    staff_step_level: string | null;
    staff_factor: string | null;
    staff_pin_kind: string | null;
  }>(
    t.db,
    'SELECT staff_id, staff_via, staff_level, staff_step_level, staff_factor, staff_pin_kind FROM scanners WHERE id = ?',
    [scannerId],
  );

describe('POST /scan/staff/badge', () => {
  it('signs the linked person in by a scan code', async () => {
    const { staff, read } = await linkedRead();
    const res = await call('/staff/badge', headers, { read });
    expect(res.status).toBe(200);
    const body = (await res.json()) as { state: string; staff: { id: string } };
    expect(body).toMatchObject({ state: 'ready', staff: { id: staff.id } });
    expect(await bound()).toMatchObject({
      staff_id: staff.id,
      staff_via: 'badge',
      staff_level: 'low',
      staff_factor: 'static',
      staff_pin_kind: null,
    });
  });

  it('refuses an unlinked read with one answer that names no one', async () => {
    const pass = await t.pass({ holderEmail: 'other@example.com' });
    const res = await call('/staff/badge', headers, {
      read: { code: pass.scanCode ?? '', method: 'camera' },
    });
    expect(res.status).toBe(403);
    const raw = await res.json();
    expect(ProblemSchema.parse(raw)).toMatchObject({ code: 'BADGE_NOT_ACCEPTED' });
    expect(JSON.stringify(raw)).not.toMatch(/other@example|manager/i);
  });
});

describe('POST /scan/staff/badge/pin', () => {
  it('answers a read that needs the personal PIN with a challenge, then signs in', async () => {
    await setting('scan.levels.signIn', 'high');
    const { staff, read } = await linkedRead();
    const hash = await hashBadgePin(t.kit.env, staff.id, '482913');
    await run(
      t.db,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1, badge_pin_mac_version = ? WHERE id = ?',
      [hash, macKeyVersion(t.kit.env), staff.id],
    );
    const asked = await call('/staff/badge', headers, { read });
    expect(asked.status).toBe(401);
    const challenge = (await asked.json()) as { code: string; challenge: string };
    expect(challenge.code).toBe('BADGE_PIN_REQUIRED');
    const done = await call('/staff/badge/pin', headers, {
      challenge: challenge.challenge,
      pin: '482913',
    });
    expect(done.status).toBe(200);
    expect(await bound()).toMatchObject({
      staff_id: staff.id,
      staff_via: 'badge',
      staff_level: 'high',
      staff_factor: 'static',
      staff_pin_kind: 'personal',
    });
    await setting('scan.levels.signIn', 'low');
  });

  it('refuses a challenge that was never issued', async () => {
    const res = await call('/staff/badge/pin', headers, { challenge: 'nope', pin: '482913' });
    expect(res.status).toBe(400);
    expect(ProblemSchema.parse(await res.json())).toMatchObject({
      code: 'BADGE_CHALLENGE_INVALID',
    });
  });
});

describe('POST /scan/staff/step-up', () => {
  it('raises a badge sign-in to High with the personal PIN', async () => {
    const { staff, read } = await linkedRead();
    const hash = await hashBadgePin(t.kit.env, staff.id, '735102');
    await run(
      t.db,
      'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = 1, badge_pin_mac_version = ? WHERE id = ?',
      [hash, macKeyVersion(t.kit.env), staff.id],
    );
    expect((await call('/staff/badge', headers, { read })).status).toBe(200);
    const res = await call('/staff/step-up', headers, { pin: '735102' });
    expect(res.status).toBe(200);
    expect(await bound()).toMatchObject({ staff_id: staff.id, staff_step_level: 'high' });
  });

  it('refuses a wrong PIN', async () => {
    const res = await call('/staff/step-up', headers, { pin: '000000' });
    expect(res.status).toBe(400);
    expect(ProblemSchema.parse(await res.json())).toMatchObject({ code: 'PIN_INVALID' });
  });
});
