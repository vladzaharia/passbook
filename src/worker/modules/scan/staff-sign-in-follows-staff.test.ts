import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { type ScanKit, setupScanKit } from './test-kit.ts';

let kit: ScanKit;
beforeAll(async () => {
  kit = await setupScanKit();
});

/** A scanner in a session that stores `auto` for sign-in, so the device row carries a materialised copy. */
async function autoDoor() {
  const scanner = await kit.scanner({});
  const sessionId = kit.fx.ids.id();
  const now = kit.clock.now();
  await run(
    kit.env.DB,
    `INSERT INTO scanning_sessions
    (id,org_id,mode,name,status,accepts,settings,time_zone,created_at,updated_at)
    SELECT ?,org_id,mode,'Auto sign-in','active','{}',json_set(settings,'$.staffSignIn','auto'),time_zone,?,? FROM scanners WHERE id=?`,
    [sessionId, now, now, scanner.id],
  );
  await run(
    kit.env.DB,
    `INSERT INTO scanning_devices
    (scanner_id,session_id,org_id,mode,surface,effective_surface,overrides)
    SELECT id,?,org_id,mode,'auto','phone','{}' FROM scanners WHERE id=?`,
    [sessionId, scanner.id],
  );
  return scanner;
}

const signInOf = async (headers: Record<string, string>) => {
  const response = await kit.get(headers, '/session');
  expect(response.status).toBe(200);
  const body = (await response.json()) as { scanner: { settings: { staffSignIn: boolean } } };
  return body.scanner.settings.staffSignIn;
};

// Each test starts with a door that has no active staff.
beforeEach(async () => {
  await run(
    kit.env.DB,
    'UPDATE scan_staff SET disabled_at = ? WHERE org_id = ? AND disabled_at IS NULL',
    [kit.clock.now(), kit.org.id],
  );
});

describe('derived staff sign-in follows the door staff', () => {
  it('turns on when the first staff member is added', async () => {
    const door = await autoDoor();
    expect(await signInOf(door.headers)).toBe(false);
    // The second read is a guard-cache hit; the add must still show.
    expect(await signInOf(door.headers)).toBe(false);
    await kit.staff('door');
    expect(await signInOf(door.headers)).toBe(true);
  });

  it('turns off and unbinds the person when the last staff member is disabled', async () => {
    const staff = await kit.staff('door');
    const door = await autoDoor();
    await run(
      kit.env.DB,
      'UPDATE scanners SET staff_id = ?, staff_since = ?, staff_seen_at = ?, staff_auth_epoch = (SELECT auth_epoch FROM scan_staff WHERE id = ?) WHERE id = ?',
      [staff.id, kit.clock.now(), kit.clock.now(), staff.id, door.id],
    );
    expect(await signInOf(door.headers)).toBe(true);
    await run(kit.env.DB, 'UPDATE scan_staff SET disabled_at = ? WHERE id = ?', [
      kit.clock.now(),
      staff.id,
    ]);
    expect(await signInOf(door.headers)).toBe(false);
    expect(
      await first(kit.env.DB, 'SELECT staff_id FROM scanners WHERE id = ?', [door.id]),
    ).toEqual({ staff_id: null });
  });
});
