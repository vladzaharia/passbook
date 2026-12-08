import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { LINK_BINDING_MAX_MS } from './repo-device-staff-link.ts';
import { STAFF_IDLE_MS, STAFF_MAX_MS } from './staff-limits.ts';
import { setupStaffLinkKit } from './staff-link-test-fixtures.ts';

const cookieOf = (res: Response) => (res.headers.get('set-cookie') ?? '').split(';')[0] ?? '';
type Session = { staff: { name: string } | null };

async function joined() {
  const k = await setupStaffLinkKit();
  const res = await k.join();
  expect(res.status).toBe(200);
  const cookie = cookieOf(res);
  const first = await k.call('GET', '/scan/session', { cookie });
  expect(((await first.json()) as Session).staff?.name).toBe(k.staff.name);
  return { k, cookie };
}

describe('a staff-link binding stands until the link or the device ends', () => {
  it('stays signed in after the idle limit and after the 12 hour cap', async () => {
    const { k, cookie } = await joined();
    for (const gap of [STAFF_IDLE_MS + 60_000, STAFF_MAX_MS + 60_000]) {
      k.kit.clock.set(k.kit.clock.now() + gap);
      const res = await k.call('GET', '/scan/session', { cookie });
      expect(res.status).toBe(200);
      expect(((await res.json()) as Session).staff?.name).toBe(k.staff.name);
    }
  });

  it('ends 30 days after the join and stays ended', async () => {
    const { k, cookie } = await joined();
    k.kit.clock.set(k.kit.clock.now() + LINK_BINDING_MAX_MS + 60_000);
    for (let i = 0; i < 2; i++) {
      const res = await k.call('GET', '/scan/session', { cookie });
      expect(((await res.json()) as Session).staff).toBeNull();
    }
  });

  it('does not renew a binding that is not on a scan device', async () => {
    const { k, cookie } = await joined();
    await run(k.kit.env.DB, "UPDATE scanners SET device_role = 'monitor' WHERE org_id = ?", [
      k.kit.org.id,
    ]);
    k.kit.clock.set(k.kit.clock.now() + STAFF_IDLE_MS + 60_000);
    for (let i = 0; i < 2; i++) {
      const res = await k.call('GET', '/scan/session', { cookie });
      expect(((await res.json()) as Session).staff).toBeNull();
    }
  });

  it('still ends when the link is removed', async () => {
    const { k, cookie } = await joined();
    k.kit.clock.set(k.kit.clock.now() + STAFF_IDLE_MS + 60_000);
    const done = await k.call(
      'DELETE',
      `/scan-staff/${k.staff.id}/link?orgId=${k.kit.org.id}`,
      k.admin,
    );
    expect(done.status).toBeLessThan(300);
    expect((await k.call('GET', '/scan/session', { cookie })).status).toBe(401);
  });

  it('does not renew once the staff PIN changed after the sign-in', async () => {
    const { k, cookie } = await joined();
    k.kit.clock.set(k.kit.clock.now() + STAFF_IDLE_MS + 60_000);
    await run(k.kit.env.DB, 'UPDATE scan_staff SET pin_set_at = ? WHERE id = ?', [
      k.kit.clock.now(),
      k.staff.id,
    ]);
    const res = await k.call('GET', '/scan/session', { cookie });
    expect(((await res.json()) as Session).staff).toBeNull();
  });
});
