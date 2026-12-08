// The customer kind through the real handler map: answers where it used to be not served.
import { beforeAll, describe, expect, it } from 'vitest';
import { galleryIds, SettingsViewSchema } from '../../../shared/contracts/scan-settings-view.ts';
import { run } from '../../platform/db.ts';
import { credentialKeysFixture } from './credential-keys-test-fixtures.ts';

const keys = credentialKeysFixture();
const fixture = keys.fixture;
const get = (path: string) => fixture.call('GET', path);

describe('GET /screen-settings and /screen-presets for the customer kind', () => {
  beforeAll(keys.setup);

  it('serves the org sheet, a schema-valid view', async () => {
    const { kit } = fixture;
    const res = await get(`/screen-settings?kind=customer&level=org&orgId=${kit.org.id}`);
    expect(res.status).toBe(200);
    expect(SettingsViewSchema.parse(await res.json()).kind).toBe('customer');
  });

  it('serves a session sheet and a device sheet', async () => {
    const session = await fixture.parent('Screens');
    const screen = await fixture.device(session.id, 'Visitor', 'customer');
    const bySession = await get(
      `/screen-settings?kind=customer&level=session&sessionId=${session.id}`,
    );
    expect(bySession.status).toBe(200);
    const byDevice = await get(
      `/screen-settings?kind=customer&level=device&sessionId=${session.id}&deviceId=${screen.id}`,
    );
    expect(byDevice.status).toBe(200);
    expect(SettingsViewSchema.parse(await byDevice.json()).level).toBe('device');
  });

  it('refuses the device sheet of a monitor and a kiosk in a session', async () => {
    const session = await fixture.parent('Screens roles');
    for (const role of ['monitor', 'kiosk']) {
      const screen = await fixture.device(session.id, `Role ${role}`, 'customer');
      await run(fixture.kit.env.DB, 'UPDATE scanners SET device_role = ? WHERE id = ?', [
        role,
        screen.id,
      ]);
      const res = await get(
        `/screen-settings?kind=customer&level=device&sessionId=${session.id}&deviceId=${screen.id}`,
      );
      expect(res.status, role).toBe(404);
    }
  });

  it('serves a screen that is a customer screen by arrangement, not a plain scanner', async () => {
    const { kit } = fixture;
    const duo = await kit.scanner({
      deviceRole: 'scan',
      settings: { display: { arrangement: 'operator-customer' } },
    });
    const plain = await kit.scanner({ deviceRole: 'scan' });
    const at = (id: string) =>
      `/screen-settings?kind=customer&level=setup&orgId=${kit.org.id}&deviceId=${id}`;
    expect((await get(at(duo.id))).status).toBe(200);
    expect((await get(at(plain.id))).status).toBe(404);
  });

  it('serves every gallery with each id once', async () => {
    for (const gallery of ['look', 'verdict_style', 'arrangement'] as const) {
      const res = await get(`/screen-presets?kind=customer&gallery=${gallery}`);
      expect(res.status, gallery).toBe(200);
      const body = (await res.json()) as { items: { id: string }[] };
      expect(body.items.map((item) => item.id)).toEqual(galleryIds('customer', gallery));
    }
  });
});
