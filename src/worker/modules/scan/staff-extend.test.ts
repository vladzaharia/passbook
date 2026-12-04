import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);
const HOUR = 3_600_000;
const MIN = 60_000;
let seq = 0;
const nextPin = () => String(417_000 + 3_917 * ++seq);

async function bound() {
  const { kit, deskTemplate, signIn, session } = fixture;
  const staff = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: nextPin() });
  const scanner = await kit.scanner({
    templateIds: [deskTemplate],
    settings: { staffSignIn: true },
  });
  await session(await signIn(scanner.headers, staff), staff.pin);
  return { staff, scanner };
}

const extend = (headers: Record<string, string>, pin: string) =>
  fixture.call('POST', '/scan/staff/extend', headers, { pin });

const row = (id: string) =>
  first<{
    staff_since: number | null;
    staff_until: number | null;
    staff_confirmed_at: number | null;
  }>(
    fixture.kit.env.DB,
    'SELECT staff_since, staff_until, staff_confirmed_at FROM scanners WHERE id = ?',
    [id],
  );

const setUntil = (id: string, until: number | null) =>
  run(fixture.kit.env.DB, 'UPDATE scanners SET staff_until = ? WHERE id = ?', [until, id]);

describe('extend a shift', () => {
  it('sign-in stamps the PIN proof, with no end of its own', async () => {
    const { kit } = fixture;
    const { scanner } = await bound();
    expect(await row(scanner.id)).toMatchObject({
      staff_until: null,
      staff_confirmed_at: kit.clock.now(),
    });
  });

  it('opens only in the last 10 minutes', async () => {
    const { problem } = fixture;
    const { staff, scanner } = await bound();
    await problem(await extend(scanner.headers, staff.pin), 409, 'STAFF_EXTEND_NOT_YET', staff.pin);
  });

  it('adds an hour for the bound PIN and counts as a fresh proof', async () => {
    const { kit, session } = fixture;
    const { staff, scanner } = await bound();
    const since = (await row(scanner.id))?.staff_since ?? 0;
    await setUntil(scanner.id, kit.clock.now() + 5 * MIN);
    kit.clock.advance(MIN);
    const body = await session(await extend(scanner.headers, staff.pin), staff.pin);
    expect(body.state).toBe('ready');
    expect(await row(scanner.id)).toMatchObject({
      staff_until: since + 5 * MIN + HOUR - 0,
      staff_confirmed_at: kit.clock.now(),
    });
  });

  it("a wrong PIN, or another person's, changes nothing", async () => {
    const { kit, problem } = fixture;
    const { scanner } = await bound();
    const other = await makeScanStaff(kit.fx, { orgId: kit.org.id, role: 'desk', pin: nextPin() });
    await setUntil(scanner.id, kit.clock.now() + 5 * MIN);
    const before = await row(scanner.id);
    await problem(await extend(scanner.headers, '000000'), 400, 'PIN_INVALID');
    await problem(await extend(scanner.headers, other.pin), 400, 'PIN_INVALID', other.pin);
    expect(await row(scanner.id)).toEqual(before);
  });

  it('clamps to 14 hours after sign-in, then refuses', async () => {
    const { kit, problem, session } = fixture;
    const { staff, scanner } = await bound();
    const since = kit.clock.now() - 13 * HOUR;
    await run(kit.env.DB, 'UPDATE scanners SET staff_since = ?, staff_until = ? WHERE id = ?', [
      since,
      kit.clock.now() + 5 * MIN,
      scanner.id,
    ]);
    await run(kit.env.DB, 'UPDATE scan_staff SET pin_set_at = ? WHERE id = ?', [
      since - 1,
      staff.id,
    ]);
    // Moving the PIN time moved the epoch; the binding is the one made under the new epoch.
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?) WHERE id = ?',
      [staff.id, scanner.id],
    );
    await session(await extend(scanner.headers, staff.pin), staff.pin);
    expect((await row(scanner.id))?.staff_until).toBe(since + 14 * HOUR);
    kit.clock.advance(55 * MIN);
    await run(kit.env.DB, 'UPDATE scanners SET staff_seen_at = ? WHERE id = ?', [
      kit.clock.now(),
      scanner.id,
    ]);
    await problem(await extend(scanner.headers, staff.pin), 409, 'STAFF_EXTEND_LIMIT', staff.pin);
  });

  it('needs a binding', async () => {
    const { kit, deskTemplate, problem } = fixture;
    const scanner = await kit.scanner({
      templateIds: [deskTemplate],
      settings: { staffSignIn: true },
    });
    await problem(await extend(scanner.headers, nextPin()), 403, 'STAFF_NOT_BOUND');
  });

  it('the binding ends at its extended end, and sign-out clears it', async () => {
    const { kit, getSession, session, signOut } = fixture;
    const { staff, scanner } = await bound();
    await setUntil(scanner.id, kit.clock.now() + 5 * MIN);
    await session(await extend(scanner.headers, staff.pin), staff.pin);
    expect((await session(await getSession(scanner.headers))).staff?.id).toBe(staff.id);
    await signOut(scanner.headers);
    expect(await row(scanner.id)).toMatchObject({ staff_until: null, staff_confirmed_at: null });
    await bound();
    const second = await bound();
    await setUntil(second.scanner.id, kit.clock.now() - 1);
    expect((await session(await getSession(second.scanner.headers))).state).toBe('staff_required');
  });
});
