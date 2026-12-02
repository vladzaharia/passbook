import { beforeAll, describe, expect, it } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { beforeBatch } from './batch-interceptor-test-support.ts';
import { staffSessionFixture } from './staff-session-test-fixtures.ts';

const fixture = staffSessionFixture();
beforeAll(fixture.setup);

const device = () =>
  fixture.kit.scanner({ templateIds: [fixture.deskTemplate], settings: { staffSignIn: true } });

describe('own PIN and the staff auth epoch', () => {
  it('a role change between the guard and the rebind cannot be followed by a PIN rebind of the stale binding', async () => {
    const { kit, signIn, call } = fixture;
    const person = await makeScanStaff(kit.fx, { orgId: kit.org.id, pin: '381726' });
    await run(kit.env.DB, 'UPDATE scan_staff SET pin_reset_required = 1 WHERE id = ?', [person.id]);
    const scanner = await device();
    await signIn(scanner.headers, person);
    const before = await first<{ pin_hash: string; pin_reset_required: number }>(
      kit.env.DB,
      'SELECT pin_hash, pin_reset_required FROM scan_staff WHERE id = ?',
      [person.id],
    );
    const { result, fired } = await beforeBatch(
      kit.env,
      'UPDATE scanners',
      (db) => run(db, "UPDATE scan_staff SET role = 'manager' WHERE id = ?", [person.id]),
      () => call('POST', '/scan/staff/pin', scanner.headers),
    );
    expect(fired).toBe(true);
    expect(result.status).toBe(409);
    expect(((await result.json()) as { code?: string }).code).toBe('SCAN_STAFF_CHANGED');
    const after = await first<{ pin_hash: string; pin_reset_required: number }>(
      kit.env.DB,
      'SELECT pin_hash, pin_reset_required FROM scan_staff WHERE id = ?',
      [person.id],
    );
    expect(after).toEqual(before);
    const bound = await first<{ staff_auth_epoch: number }>(
      kit.env.DB,
      'SELECT staff_auth_epoch FROM scanners WHERE id = ?',
      [scanner.id],
    );
    const epoch = await first<{ auth_epoch: number }>(
      kit.env.DB,
      'SELECT auth_epoch FROM scan_staff WHERE id = ?',
      [person.id],
    );
    expect(bound?.staff_auth_epoch).not.toBe(epoch?.auth_epoch);
  });
});
