import { beforeAll, describe, expect, it } from 'vitest';
import { type FlowKit, flowKit } from './badge-flow-test-fixtures.ts';
import { credentialLevel } from './badge-level.ts';
import { nextUid } from './badge-resolve-test-fixtures.ts';
import { badgePinMisses } from './repo-badge-pin-counters.ts';
import { enrolledSunTag, sunKeyset, sunTap } from './sun-test-fixtures.ts';

let f: FlowKit;
beforeAll(async () => {
  f = await flowKit();
});

const PIN = '482913';
const WRONG = '000000';

async function asked(
  device?: Awaited<ReturnType<FlowKit['device']>>,
  person?: Awaited<ReturnType<FlowKit['person']>>,
) {
  await f.policy('high');
  const p = person ?? (await f.person(PIN));
  const d = device ?? (await f.device());
  const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, p.read));
  return { ...p, d, challenge };
}

/** A fresh challenge per try: one challenge allows only three. */
async function guess(
  d: Parameters<FlowKit['badge']>[0],
  read: Parameters<FlowKit['badge']>[1],
  n: number,
  pin = WRONG,
) {
  const out: number[] = [];
  for (let i = 0; i < n; i++) {
    const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, read));
    out.push((await f.badgePin(d, challenge, pin)).status);
  }
  return out;
}

const misses = (d: { id: string }, staffId: string) =>
  badgePinMisses(f.db, { orgId: f.kit.org.id, scannerId: d.id, staffId }, f.kit.clock.now());

describe('PIN attempts', () => {
  it('counts a wrong PIN on the device and the person', async () => {
    const { d, challenge, staffId } = await asked();
    const res = await f.badgePin(d, challenge, WRONG);
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: 'PIN_INVALID' });
    expect(await misses(d, staffId)).toMatchObject({ device: 1, person: 1 });
  });

  it('gives the attempt back for a right PIN', async () => {
    const { d, challenge, staffId } = await asked();
    expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
    expect(await misses(d, staffId)).toMatchObject({ device: 0, person: 0 });
  });

  it('locks a device after 5 misses and refuses even the right PIN', async () => {
    const { d, challenge, staffId, read } = await asked();
    expect(await guess(d, read, 5)).toEqual([400, 400, 400, 400, 400]);
    const res = await f.badgePin(d, challenge, PIN);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: 'PIN_LOCKED' });
    expect((await f.bound(d)).staff_id).toBeNull();
    expect((await misses(d, staffId)).device).toBe(5);
  });

  it('holds the device cap under parallel guesses', async () => {
    const { d, staffId, read } = await asked();
    const challenges: string[] = [];
    for (let i = 0; i < 12; i++)
      challenges.push((await f.body<{ challenge: string }>(await f.badge(d, read))).challenge);
    const all = await Promise.all(challenges.map((c) => f.badgePin(d, c, WRONG)));
    const codes = all.map((r) => r.status).sort();
    expect(codes.filter((c) => c === 400)).toHaveLength(5);
    expect(codes.filter((c) => c === 429)).toHaveLength(7);
    expect((await misses(d, staffId)).device).toBe(5);
  });

  it('reopens the device after its window', async () => {
    const { d, read } = await asked();
    await guess(d, read, 5);
    f.kit.clock.advance(5 * 60_000 + 1);
    const fresh = await f.body<{ challenge: string }>(await f.badge(d, read));
    expect((await f.badgePin(d, fresh.challenge, PIN)).status).toBe(200);
  });

  it('keeps the device cap per device: another device still tries', async () => {
    const a = await asked();
    await guess(a.d, a.read, 5);
    const b = await asked(undefined, a);
    expect((await f.badgePin(b.d, b.challenge, PIN)).status).toBe(200);
  });

  it('locks a person on every device after 20 misses', async () => {
    const first = await asked();
    await guess(first.d, first.read, 5);
    for (let n = 0; n < 3; n++) {
      const x = await asked(undefined, first);
      await guess(x.d, x.read, 5);
    }
    const last = await asked(undefined, first);
    const res = await f.badgePin(last.d, last.challenge, PIN);
    expect(res.status).toBe(429);
    expect(await res.json()).toMatchObject({ code: 'PIN_LOCKED' });
  });

  it('counts a wrong PIN on a step-up and locks it on the same caps', async () => {
    await f.policy('low');
    const { read, staffId } = await f.person(PIN);
    const d = await f.device();
    expect((await f.badge(d, read)).status).toBe(200);
    for (let i = 0; i < 5; i++) expect((await f.stepUp(d, { pin: WRONG })).status).toBe(400);
    expect((await f.stepUp(d, { pin: PIN })).status).toBe(429);
    expect((await misses(d, staffId)).device).toBe(5);
    expect((await f.bound(d)).staff_step_level).toBeNull();
  });
});

describe('a wrong PIN says nothing about the PIN', () => {
  it('answers a person with no PIN set like a person with a wrong one', async () => {
    await f.policy('low');
    const withPin = await f.person(PIN);
    const without = await f.person();
    const a = await f.device();
    const b = await f.device();
    await f.badge(a, withPin.read);
    await f.badge(b, without.read);
    const x = await f.stepUp(a, { pin: WRONG });
    const y = await f.stepUp(b, { pin: WRONG });
    const pick = async (r: Response) => {
      const b = await f.body<{ code: string; detail: string }>(r);
      return [r.status, b.code, b.detail];
    };
    expect(await pick(x)).toEqual(await pick(y));
  });

  it('counts a miss for a person with no PIN set as for any other', async () => {
    await f.policy('low');
    const without = await f.person();
    const d = await f.device();
    await f.badge(d, without.read);
    await f.stepUp(d, { pin: WRONG });
    expect((await misses(d, without.staffId)).device).toBe(1);
  });
});

describe('PIN hash rotation', () => {
  async function rotated<T>(fn: () => Promise<T>): Promise<T> {
    const env = f.kit.env as unknown as Record<string, string | undefined>;
    const before = { v: env.MAC_KEY_VERSION, p: env.MAC_KEY_VERSION_PREVIOUS };
    env.KEK_V2 = btoa(String.fromCharCode(...new Uint8Array(32).fill(9)));
    env.MAC_KEY_VERSION = '2';
    env.MAC_KEY_VERSION_PREVIOUS = '1';
    try {
      return await fn();
    } finally {
      env.KEK_V2 = undefined;
      env.MAC_KEY_VERSION = before.v;
      env.MAC_KEY_VERSION_PREVIOUS = before.p;
    }
  }
  const stored = (staffId: string) =>
    f.db
      .prepare(
        'SELECT badge_pin_hash AS hash, badge_pin_mac_version AS v, badge_pin_set_at AS at FROM scan_staff WHERE id = ?',
      )
      .bind(staffId)
      .first<{ hash: string; v: number; at: number }>();

  it('rehashes a PIN made under the old MAC root when it signs in', async () => {
    await f.policy('high');
    const p = await f.person();
    const old = await f.setPin(p.staffId, PIN, 1);
    const d = await f.device();
    await rotated(async () => {
      const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, p.read));
      expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
    });
    const row = await stored(p.staffId);
    expect(row?.v).toBe(2);
    expect(row?.hash).not.toBe(old);
    expect(row?.at).toBe(1);
  });

  it('leaves the signing-in device bound after its own rehash', async () => {
    await f.policy('high');
    const p = await f.person();
    await f.setPin(p.staffId, PIN, 1);
    const d = await f.device();
    await rotated(async () => {
      const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, p.read));
      await f.badgePin(d, challenge, PIN);
      await f.session(d);
    });
    expect((await f.bound(d)).staff_id).toBe(p.staffId);
  });

  // DEFECT (known limit): the rehash moves auth_epoch, which ends the person's other bindings (repo-device-badge-bind.ts).
  it.fails('leaves the person signed in on their other device after a rehash', async () => {
    await f.policy('low');
    const p = await f.person();
    await f.setPin(p.staffId, PIN, 1);
    const other = await f.device();
    expect((await f.badge(other, p.read)).status).toBe(200);
    await f.policy('high');
    const d = await f.device();
    await rotated(async () => {
      const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, p.read));
      expect((await f.badgePin(d, challenge, PIN)).status).toBe(200);
    });
    await f.session(other);
    expect((await f.bound(other)).staff_id).toBe(p.staffId);
  });

  it('refuses a wrong PIN under either root', async () => {
    await f.policy('high');
    const p = await f.person();
    await f.setPin(p.staffId, PIN, 1);
    const d = await f.device();
    await rotated(async () => {
      const { challenge } = await f.body<{ challenge: string }>(await f.badge(d, p.read));
      expect((await f.badgePin(d, challenge, WRONG)).status).toBe(400);
    });
  });

  // DEFECT (known limit): a step-up verifies the old-root PIN but writes no rehash (staff-step-up.ts).
  it.fails('rehashes a PIN made under the old root when a step-up verifies it', async () => {
    await f.policy('low');
    const p = await f.person();
    const old = await f.setPin(p.staffId, PIN, 1);
    const d = await f.device();
    expect((await f.badge(d, p.read)).status).toBe(200);
    await rotated(async () => {
      expect((await f.stepUp(d, { pin: PIN })).status).toBe(200);
    });
    expect((await stored(p.staffId))?.hash).not.toBe(old);
  });
});

describe('level of a sign-in', () => {
  it('comes from the PIN actually verified: a Basic read at Low stays Low', async () => {
    await f.policy('low');
    const p = await f.person(PIN);
    const d = await f.device();
    expect((await f.badge(d, p.read)).status).toBe(200);
    expect((await f.bound(d)).staff_level).toBe('low');
  });

  it('comes from the PIN actually verified: a Secure read plus PIN is High', async () => {
    await f.policy('high');
    const pass = await f.pass();
    const ks = await sunKeyset(f.kit, f.kit.org.id);
    const uid = nextUid('04c3');
    await enrolledSunTag(f.kit, ks, uid, pass, 5);
    const staffId = await f.linkTo(pass);
    await f.setPin(staffId, PIN);
    const d = await f.device();
    const { challenge } = await f.body<{ challenge: string }>(
      await f.badge(d, { tag: await sunTap(ks, uid, 6), method: 'nfc' }),
    );
    await f.badgePin(d, challenge, PIN);
    expect((await f.bound(d)).staff_level).toBe('high');
  });

  it('is not raised by a level the client names', async () => {
    await f.policy('low');
    const p = await f.person(PIN);
    const d = await f.device();
    await f.post(d, '/staff/badge', { read: p.read, level: 'high', pin: PIN });
    expect((await f.bound(d)).staff_level).not.toBe('high');
  });

  it('is Medium for a staff PIN alone while badges are on', () => {
    expect(credentialLevel({ factor: 'staff-pin', pin: 'none' }, { enabled: true })).toBe('medium');
  });

  it('is High for a staff PIN alone when no badges are configured', () => {
    expect(credentialLevel({ factor: 'staff-pin', pin: 'none' }, { enabled: false })).toBe('high');
  });

  it('takes the higher of a Low badge and the staff PIN', () => {
    expect(credentialLevel({ factor: 'static', pin: 'staff' }, { enabled: true })).toBe('medium');
  });

  it('does not let the staff PIN lower a Secure badge', () => {
    expect(credentialLevel({ factor: 'secure-nfc', pin: 'staff' }, { enabled: true })).toBe(
      'medium',
    );
  });

  it('puts a badge with the personal PIN at High', () => {
    expect(credentialLevel({ factor: 'static', pin: 'personal' }, { enabled: true })).toBe('high');
  });
});
