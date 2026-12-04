import { beforeAll, describe, expect, it } from 'vitest';
import { run } from '../../platform/db.ts';
import { allowedSurfacesFor } from './allowed-surfaces.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const report = {
  capabilities: {
    width: 1000,
    height: 800,
    touch: true,
    camera: 'available',
    keyboard: true,
    nativeBarcode: false,
    surfaces: ['phone', 'operator'],
    preferred: 'operator',
  },
};

async function setDesk(value: 0 | 1) {
  const { kit } = fixture;
  await run(
    kit.env.DB,
    `INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, 'scanning.desk', ?, 1)`,
    [kit.org.id, String(value)],
  );
}

describe('workspace device allowedSurfaces', () => {
  it.each([
    { name: 'staff device', surface: 'phone' },
    { name: 'customer screen', surface: 'customer' },
    { name: 'monitor', surface: 'desk' },
  ])('lists both layouts for a $name when the plan has the desk console', async ({ surface }) => {
    const { parent, device, pair, call } = fixture;
    await setDesk(1);
    const made = await device((await parent(`Allowed ${surface}`)).id, `Dev ${surface}`, surface);
    const headers = await pair(made.pairing?.code ?? '');
    const response = await call('POST', '/scan/device', report, headers);
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      device: { allowedSurfaces: ['phone', 'operator'] },
    });
  });

  it.each([
    { name: 'staff device', surface: 'phone' },
    { name: 'customer screen', surface: 'customer' },
    { name: 'monitor', surface: 'desk' },
  ])(
    'lists Handheld only for a $name once the plan loses the desk console',
    async ({ surface }) => {
      const { parent, device, pair, call } = fixture;
      await setDesk(0);
      const made = await device((await parent(`Denied ${surface}`)).id, `Den ${surface}`, surface);
      const headers = await pair(made.pairing?.code ?? '');
      const response = await call('POST', '/scan/device', report, headers);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ device: { allowedSurfaces: ['phone'] } });
    },
  );

  it('waives the desk console in Test and not in Live', async () => {
    const { kit } = fixture;
    await setDesk(0);
    expect(await allowedSurfacesFor(kit.ctx, kit.org.id, 'live')).toEqual(['phone']);
    expect(await allowedSurfacesFor(kit.ctx, kit.org.id, 'test')).toEqual(['phone', 'operator']);
  });
});
