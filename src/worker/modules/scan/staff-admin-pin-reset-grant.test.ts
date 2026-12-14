import { beforeEach, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { createServiceContext } from '../../platform/service-context.ts';
import { namedDayKey } from './repo-pin-tag.ts';
import { getStaffAdmin } from './repo-staff.ts';
import { setupStaffAdminTestKit } from './staff-admin-test-fixtures.ts';
import { commitPinReset } from './staff-admin-writes.ts';

const kit = setupStaffAdminTestKit();
let env: typeof kit.env;
let f: typeof kit.f;
let clock: typeof kit.clock;
let orgId: typeof kit.orgId;
beforeEach(() => {
  ({ env, f, clock, orgId } = kit);
});

const counter = (staffId: string) =>
  first<{ count: number }>(env.DB, 'SELECT count FROM counters WHERE key = ?', [
    namedDayKey(staffId, 'live'),
  ]);
const resetAudits = async () =>
  (
    await first<{ n: number }>(
      env.DB,
      "SELECT COUNT(*) AS n FROM audit_log WHERE action = 'scan_staff.pin_reset'",
    )
  )?.n;

describe('a PIN reset grant', () => {
  it('clears the day counter when it commits', async () => {
    const person = await makeScanStaff(f, { orgId, role: 'door', pin: '482913' });
    await run(env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, 0, 2)', [
      namedDayKey(person.id, 'live'),
    ]);
    expect((await kit.send('POST', kit.resetPath(person.id))).status).toBe(200);
    expect(await counter(person.id)).toBeNull();
    expect(await resetAudits()).toBe(1);
  });

  it('keeps the day counter and writes no audit when a stale epoch refuses it', async () => {
    const person = await makeScanStaff(f, { orgId, role: 'door', pin: '482913' });
    await run(env.DB, 'INSERT INTO counters (key, window_start, count) VALUES (?, 0, 2)', [
      namedDayKey(person.id, 'live'),
    ]);
    const stale = await getStaffAdmin(env.DB, orgId, person.id);
    if (!stale) throw new Error('Missing staff fixture.');
    await run(env.DB, 'UPDATE scan_staff SET auth_epoch = auth_epoch + 1 WHERE id = ?', [
      person.id,
    ]);
    const ctx = createServiceContext(env, { clock });
    const { authority } = await kit.serviceAuthority(ctx);
    await expect(
      commitPinReset(ctx, authority.userId, authority, stale, true),
    ).rejects.toMatchObject({
      status: 409,
    });
    expect(await counter(person.id)).toEqual({ count: 2 });
    expect(await resetAudits()).toBe(0);
  });
});
