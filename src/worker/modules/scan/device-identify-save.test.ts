import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { typeSwitchFixture } from './device-type-switch-test-fixtures.ts';

const t = typeSwitchFixture();
const { fx, deviceAs, path } = t;
beforeAll(() => t.setup('Identify save'));

describe('device identify save', () => {
  it('checks the role the device ends up with', async () => {
    const scanner = await deviceAs('scanner', 'id-scanner');
    const ok = await fx.call('PATCH', path(scanner), {
      surface: 'phone',
      overrides: { identify: 'allowed' },
    });
    expect(ok.status).toBe(200);
    const customer = await deviceAs('customer', 'id-customer');
    const refused = await fx.call('PATCH', path(customer), { overrides: { identify: 'allowed' } });
    await expectProblem(refused, 403, 'IDENTIFY_DEVICE');
    const off = await fx.call('PATCH', path(customer), { overrides: { identify: 'off' } });
    expect(off.status).toBe(200);
  });
});
