import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { namedDayKey } from './repo-pin-tag.ts';
import { PIN_MISSES_PER_STAFF_HOUR, PIN_PERSON_WINDOW_MS } from './staff-pin.ts';
import { PIN_MISSES_PER_STAFF_DAY } from './staff-pin-day.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);

const device = (mode: 'live' | 'test') =>
  fixture.kit.scanner({
    mode,
    templateIds: [fixture.deskTemplate],
    settings: { staffSignIn: true },
  });
const spend = (key: string, count: number, size = PIN_PERSON_WINDOW_MS) =>
  run(fixture.kit.env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, ?, ?)', [
    key,
    fixture.kit.clock.now() - (fixture.kit.clock.now() % size),
    count,
  ]);

describe('wrong PINs for one person across devices', () => {
  it('refuse another Live device once Live devices spent the hour; Test misses do not count', async () => {
    const { kit, problem, signIn } = fixture;
    const person = await makeScanStaff(kit.fx, { orgId: kit.org.id, pin: '731905' });
    const liveA = await device('live');
    const liveB = await device('live');
    const testDev = await device('test');
    const third = await device('live');
    await spend(`scan:pin:${testDev.id}:${person.id}`, PIN_MISSES_PER_STAFF_HOUR);
    // Only a Test device spent it: a Live device still reaches the PIN check.
    await problem(await signIn(third.headers, person, '000000'), 400, 'PIN_INVALID');
    await spend(`scan:pin:${liveA.id}:${person.id}`, PIN_MISSES_PER_STAFF_HOUR - 1);
    await spend(`scan:pin:${liveB.id}:${person.id}`, 1);
    await problem(await signIn(third.headers, person, '000000'), 429, 'RATE_LIMITED');
  });
});

describe('the named PIN day is per mode', () => {
  it('a Test device spending the day leaves Live sign-in open, and unlock clears the Test row', async () => {
    const { kit, session, problem, signIn, call, fake } = fixture;
    const person = await makeScanStaff(kit.fx, { orgId: kit.org.id, pin: '731906' });
    const key = namedDayKey(person.id, 'test');
    await spend(key, PIN_MISSES_PER_STAFF_DAY, 24 * 3_600_000);
    await problem(await signIn((await device('test')).headers, person), 429, 'RATE_LIMITED');
    await session(await signIn((await device('live')).headers, person));
    const unlocked = await call(
      'POST',
      `/scan-staff/${person.id}/unlock-pin?orgId=${encodeURIComponent(kit.org.id)}`,
      fake.admin(),
    );
    expect(unlocked.status).toBe(200);
    expect(await first(kit.env.DB, 'SELECT 1 AS n FROM counters WHERE key = ?', [key])).toBeNull();
  });
});
