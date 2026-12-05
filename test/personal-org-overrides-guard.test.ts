import { beforeAll, describe, expect, it } from 'vitest';
import { ManualClock } from '../src/worker/platform/clock.ts';
import { first, run } from '../src/worker/platform/db.ts';
import type { AppEnv } from '../src/worker/platform/env.ts';
import { fixtures, makeEnv, makeOrg, makeUser, setLimit } from './helpers/index.ts';

let env: AppEnv;
let personalId: string;
let regularId: string;
const insert = (orgId: string, key = 'scan.maxDevices') =>
  run(
    env.DB,
    'INSERT INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, 1)',
    [orgId, key, '5'],
  );

beforeAll(async () => {
  env = await makeEnv();
  const f = fixtures(env, new ManualClock());
  const user = await makeUser(f);
  personalId = (await makeOrg(f, { personalUserId: user.id })).id;
  regularId = (await makeOrg(f)).id;
});

describe('a personal org takes no entitlement overrides', () => {
  it('refuses an insert and a replace for a personal org', async () => {
    await expect(insert(personalId)).rejects.toThrow(/takes no entitlement overrides/);
    await expect(setLimit(env.DB, personalId, 'scan.maxDevices', 5)).rejects.toThrow(
      /takes no entitlement overrides/,
    );
    expect(
      await first(env.DB, 'SELECT 1 AS n FROM org_entitlement_overrides WHERE org_id = ?', [
        personalId,
      ]),
    ).toBeNull();
  });

  it('refuses an update that moves an existing override onto a personal org', async () => {
    await insert(regularId);
    await expect(
      run(env.DB, 'UPDATE org_entitlement_overrides SET org_id = ? WHERE org_id = ?', [
        personalId,
        regularId,
      ]),
    ).rejects.toThrow(/./);
  });

  it('still stores, updates and removes overrides for other orgs', async () => {
    await setLimit(env.DB, regularId, 'scan.maxDevices', 7);
    await run(env.DB, "UPDATE org_entitlement_overrides SET value = '9' WHERE org_id = ?", [
      regularId,
    ]);
    const row = await first<{ value: string }>(
      env.DB,
      'SELECT value FROM org_entitlement_overrides WHERE org_id = ?',
      [regularId],
    );
    expect(row?.value).toBe('9');
    await run(env.DB, 'DELETE FROM org_entitlement_overrides WHERE org_id = ?', [regularId]);
  });
});
