import { beforeEach, describe, expect, it } from 'vitest';
import { fakeAuth, makeScanStaff, makeUser } from '../../../../test/helpers/index.ts';
import type { Mode } from '../../../shared/contracts/common.ts';
import { createApp } from '../../app.ts';
import { all, run } from '../../platform/db.ts';
import type { AppEnv } from '../../platform/env.ts';
import { staffPinsOnRoot } from '../status/repo.ts';
import { type BadgeKit, badgeKit } from './badge-storage-test-fixtures.ts';
import { getBadgeSetup } from './repo-badge-setup.ts';
import { grantScanMembership, ORIGIN } from './test-kit.ts';

let b: BadgeKit;
let fake: ReturnType<typeof fakeAuth>;
let app: ReturnType<typeof createApp>;
let staffId: string;
let adminId: string;

beforeEach(async () => {
  b = await badgeKit();
  fake = fakeAuth(ORIGIN);
  fake.bindSessions(b.db, b.kit.clock);
  app = createApp({ stores: fake.stores, clock: b.kit.clock });
  staffId = (await makeScanStaff(b.kit.fx, { orgId: b.kit.org.id, role: 'manager' })).id;
  adminId = (await makeUser(b.kit.fx)).id;
  await grantScanMembership(b.kit.fx, b.kit.org.id, adminId);
});

const now = () => b.kit.clock.now();
const call = (
  method: string,
  path: string,
  mode: Mode,
  body: unknown = undefined,
  env: AppEnv = b.kit.env,
) =>
  app.request(
    `${ORIGIN}/api/v1/scan-staff/${path}?orgId=${b.kit.org.id}`,
    {
      method,
      headers: {
        ...fake.session({ userId: adminId, roles: ['user'], authTime: now(), mode }),
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    },
    env,
  );

const link = async (mode: Mode, n: number) => {
  const passId = (await b.pass({ mode, holderEmail: `h${n}@org.test` })).id;
  const res = await call('POST', `${staffId}/badges`, mode, { passId });
  return ((await res.json()) as { id: string }).id;
};
const hashOf = async (id: string) => (await getBadgeSetup(b.db, b.kit.org.id, id))?.hash ?? null;
const setPin = (hash: string | null) =>
  run(
    b.db,
    'UPDATE scan_staff SET badge_pin_hash = ?, badge_pin_set_at = ?, badge_pin_mac_version = 1, updated_at = ? WHERE id = ?',
    [hash, now(), now(), staffId],
  );

describe('BO3 reset clears codes in every mode', () => {
  it('with no PIN set, a reset from Test still kills the Live code and audits the count', async () => {
    const live = await link('live', 5);
    expect((await call('POST', `${staffId}/badge-pin/reset`, 'test', {})).status).toBe(200);
    expect(await hashOf(live)).toBeNull();
    const rows = await all<{ detail: string }>(
      b.db,
      "SELECT detail FROM audit_log WHERE target_id = ? AND action = 'scan_staff.badge_setup_code'",
      [staffId],
    );
    expect(rows.map((r) => r.detail).join()).toContain('"cleared":1');
  });

  it('with no PIN set, a reset from Live kills the Test code', async () => {
    const test = await link('test', 3);
    expect((await call('POST', `${staffId}/badge-pin/reset`, 'live', {})).status).toBe(200);
    expect(await hashOf(test)).toBeNull();
  });
});

describe('BO3 racing PIN change', () => {
  it('fails the issue when a PIN change lands between prepare and commit', async () => {
    const id = await link('live', 4);
    const real = b.kit.env.DB;
    let fired = false;
    const DB = new Proxy(real, {
      get(target, key) {
        if (key === 'batch')
          return async (statements: D1PreparedStatement[]) => {
            if (!fired) {
              fired = true;
              await setPin('h');
              await setPin(null);
            }
            return target.batch(statements);
          };
        const value = Reflect.get(target, key, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const res = await call('POST', `${staffId}/badges/${id}/setup-code`, 'live', undefined, {
      ...b.kit.env,
      DB,
    });
    expect(res.status).toBe(409);
    expect(await hashOf(id)).toBeNull();
    expect((await call('POST', `${staffId}/badges/${id}/setup-code`, 'live')).status).toBe(200);
  });
});

describe('BO3 root retirement counts', () => {
  it('counts unexpired setup codes on their root, and not expired ones', async () => {
    const pins = await staffPinsOnRoot(b.db, 1, 1);
    const before = await staffPinsOnRoot(b.db, 1, 1, now());
    const id = await link('live', 6);
    const setup = await getBadgeSetup(b.db, b.kit.org.id, id);
    expect(setup?.macVersion).toBe(1);
    expect(await staffPinsOnRoot(b.db, 1, 1, now())).toBe(before + 1);
    expect(await staffPinsOnRoot(b.db, 1, 1)).toBe(pins);
    expect(await staffPinsOnRoot(b.db, 1, 1, (setup?.expiresAt ?? 0) + 1)).toBeLessThan(before + 1);
  });
});
