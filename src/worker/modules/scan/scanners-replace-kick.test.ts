import { describe, expect, it, vi } from 'vitest';
import { makeScanStaff } from '../../../../test/helpers/index.ts';
import { first, run } from '../../platform/db.ts';
import { kickScreen } from './live.ts';
import {
  admin,
  consoleCall,
  create,
  env,
  f,
  orgId,
  pairCall,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

vi.mock('./live.ts', async (orig) => ({
  ...(await orig<typeof import('./live.ts')>()),
  kickScreen: vi.fn(async () => undefined),
}));

setupScannerFixture();

const pairNew = async (name: string) => {
  const { body } = await create({ name });
  const paired = await pairCall('', body.pairing?.code ?? '');
  expect(paired.status).toBe(200);
  return body.id;
};
const codeFor = async (id: string, replaces: string) =>
  (
    (await (await consoleCall('POST', `/${id}/pairing`, { replaces }, admin())).json()) as {
      code: string;
    }
  ).code;
const state = (id: string) =>
  first<{ staff_id: string | null; key: string | null }>(
    env.DB,
    `SELECT s.staff_id, (SELECT d.device_key FROM scanning_devices d WHERE d.scanner_id = s.id) AS key FROM scanners s WHERE s.id = ?`,
    [id],
  );

describe('replacement redeem cleanup', () => {
  it('releases the device key, clears the staff binding and kicks the old device', async () => {
    const old = await pairNew('Kicked');
    const staff = await makeScanStaff(f, { orgId });
    await run(env.DB, 'UPDATE scanners SET staff_id = ?, staff_since = 1 WHERE id = ?', [
      staff.id,
      old,
    ]);
    await run(env.DB, "UPDATE scanning_devices SET device_key = 'k1' WHERE scanner_id = ?", [old]);
    expect(await state(old)).toEqual({ staff_id: staff.id, key: 'k1' });
    const fresh = await create({ name: 'Fresh' });
    const res = await pairCall('', await codeFor(fresh.body.id, old));
    expect(res.status, await res.clone().text()).toBe(200);
    expect(await state(old)).toEqual({ staff_id: null, key: null });
    expect(vi.mocked(kickScreen)).toHaveBeenCalledWith(expect.anything(), orgId, 'live', old);
  });

  it('still returns the new device its token when the kick throws', async () => {
    const old = await pairNew('Kick fails');
    vi.mocked(kickScreen).mockRejectedValueOnce(new Error('hub down'));
    const fresh = await create({ name: 'Fresh' });
    const res = await pairCall('', await codeFor(fresh.body.id, old));
    expect(res.status).toBe(200);
    expect(res.headers.get('set-cookie')).toContain('__Host-wallet_scan=');
  });
});
