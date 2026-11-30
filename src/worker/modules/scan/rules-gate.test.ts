import { describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { run } from '../../platform/db.ts';
import {
  admin,
  consoleCall,
  create,
  env,
  orgId,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();

const setPlan = (preset: string) =>
  run(env.DB, 'UPDATE org_entitlements SET preset = ? WHERE org_id = ?', [preset, orgId]);

const refused = async (settings: Record<string, unknown>, headers = admin()) => {
  const { res } = await create({ settings }, headers);
  await expectProblem(res, 403, 'FEATURE_NOT_INCLUDED');
};

describe('scanner rule save', () => {
  it('Stub refuses in/out, capacity and approvals', async () => {
    await setPlan('trial');
    await refused({ direction: 'both' });
    await refused({ hardLimit: true });
    await refused({ approvals: 'desk' });
  });

  it('a level below capacity refuses the hard limit only', async () => {
    await setPlan('starter');
    expect((await create({ settings: { direction: 'both' } })).res.status).toBe(201);
    await refused({ hardLimit: true });
    await setPlan('standard');
    expect((await create({ settings: { approvals: 'desk' } })).res.status).toBe(201);
    await refused({ hardLimit: true });
  });

  it('a capacity plan accepts them all', async () => {
    await setPlan('business');
    const { res } = await create({ settings: { hardLimit: true, approvals: 'desk' } });
    expect(res.status).toBe(201);
  });

  it('Test is waived, and a feature the scanner already had stays editable after a downgrade', async () => {
    await setPlan('trial');
    expect((await create({ settings: { direction: 'both' } }, admin('test'))).res.status).toBe(201);
    await setPlan('business');
    const { body } = await create({ settings: { direction: 'both' } });
    await setPlan('trial');
    const res = await consoleCall('PATCH', `/${body.id}`, { settings: { lookup: false } });
    expect(res.status).toBe(200);
    await expectProblem(
      await consoleCall('PATCH', `/${body.id}`, { settings: { hardLimit: true } }),
      403,
      'FEATURE_NOT_INCLUDED',
    );
  });
});
