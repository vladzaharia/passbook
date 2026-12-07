import { describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import {
  codeOf,
  consoleCall,
  create,
  env,
  setupScannerFixture,
} from './scanners-split-test-fixtures.ts';

setupScannerFixture();

describe('scanner identify setting', () => {
  it('saves on a staff device', async () => {
    const { body } = await create();
    const res = await consoleCall('PATCH', `/${body.id}`, { settings: { identify: 'allowed' } });
    expect(res.status).toBe(200);
  });

  it('refuses allowed on a customer screen and still saves off', async () => {
    const { body } = await create();
    await run(
      env.DB,
      "UPDATE scanners SET kind = 'display', device_role = 'customer' WHERE id = ?",
      [body.id],
    );
    const refused = await consoleCall('PATCH', `/${body.id}`, {
      settings: { identify: 'default' },
    });
    expect(refused.status).toBe(403);
    expect(await codeOf(refused)).toBe('IDENTIFY_DEVICE');
    const off = await consoleCall('PATCH', `/${body.id}`, { settings: { identify: 'off' } });
    expect(off.status).toBe(200);
  });
});
