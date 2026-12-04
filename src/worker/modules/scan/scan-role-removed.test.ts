import { beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

describe('POST /scan/role', () => {
  it('is gone: a paired device gets 404 and keeps its role and surface', async () => {
    const { kit, parent, device, pair, call } = fixture;
    const made = await device((await parent('Role removed')).id, 'Role removed device', 'phone');
    const headers = await pair(made.pairing?.code ?? '');
    const read = () =>
      first(
        kit.env.DB,
        `SELECT s.device_role, d.surface FROM scanners s
         JOIN scanning_devices d ON d.scanner_id = s.id WHERE s.id = ?`,
        [made.id],
      );
    const before = await read();
    const res = await call('POST', '/scan/role', { to: 'customer' }, headers);
    expect(res.status).toBe(404);
    expect(await read()).toEqual(before);
  });
});
