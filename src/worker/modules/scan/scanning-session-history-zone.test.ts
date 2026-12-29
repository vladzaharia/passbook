import { expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { ScanningSessionDetailSchema } from '../../../shared/contracts/scanning-sessions.ts';
import { first, run } from '../../platform/db.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';

async function setup() {
  const fixture = scanningSessionsFixture();
  await fixture.setup();
  const { call, fake, kit } = fixture;
  const db = kit.env.DB;
  const headers = fake.admin({ mode: 'test' });
  const path = '/scanning-sessions';
  const create = (zone: string, auth = headers) =>
    call(
      'POST',
      path,
      {
        orgId: kit.org.id,
        name: 'History desk',
        timeZone: 'UTC',
        settings: { profileHistoryZoneId: zone },
      },
      auth,
    );
  async function zone(orgId = kit.org.id) {
    const id = kit.ctx.ids.id();
    await run(
      db,
      `INSERT INTO scan_zones(id,org_id,key,name,time_zone,created_at,updated_at)
       VALUES (?,?,?,?,'UTC',1,1)`,
      [id, orgId, id, id],
    );
    return id;
  }
  return { fixture, headers, db, create, zone };
}

it('stores a separate Test history zone and hides it from paired staff and customer workspaces', async () => {
  const { fixture, headers, db, create, zone } = await setup();
  const { call, pair } = fixture;
  const firstZone = await zone();
  const secondZone = await zone();
  const response = await create(firstZone);
  expect(response.status, await response.clone().text()).toBe(201);
  const session = ScanningSessionDetailSchema.parse(await response.json());
  expect(session.settings.profileHistoryZoneId).toBe(firstZone);
  expect(session.zoneIds).toEqual([]);
  const path = `/scanning-sessions/${session.id}`;
  const credentials = [];
  for (const role of ['scan', 'customer']) {
    const device = await call('POST', `${path}/devices`, { name: role, deviceRole: role }, headers);
    expect(device.status, await device.clone().text()).toBe(201);
    const data = await device.json<{ pairing: { code: string } }>();
    credentials.push(await pair(data.pairing.code));
  }
  const patch = async (settings: object) => {
    const result = await call('PATCH', path, { settings }, headers);
    expect(result.status, await result.clone().text()).toBe(200);
    return ScanningSessionDetailSchema.parse(await result.json());
  };
  expect((await patch({ lookup: false })).settings.profileHistoryZoneId).toBe(firstZone);
  const updated = await patch({ profileHistoryZoneId: secondZone });
  expect(updated.settings.profileHistoryZoneId).toBe(secondZone);
  expect(updated.zoneIds).toEqual([]);
  expect(JSON.stringify(updated.devices)).not.toContain('profileHistoryZoneId');
  for (const credential of credentials) {
    const device = await call('GET', '/scan/session', undefined, credential);
    expect(device.status).toBe(200);
    expect(await device.text()).not.toContain('profileHistoryZoneId');
  }
  const cleared = await patch({ profileHistoryZoneId: null });
  expect(cleared.settings.profileHistoryZoneId).toBeUndefined();
  const row = await first<{ settings: string }>(
    db,
    'SELECT settings FROM scanning_sessions WHERE id=?',
    [session.id],
  );
  expect(row?.settings).not.toContain('profileHistoryZoneId');
});

it('refuses foreign, archived and Live history locations without changing the current choice', async () => {
  const { fixture, headers, db, create, zone } = await setup();
  const active = await zone();
  const foreign = await zone((await makeOrg(fixture.kit.fx)).id);
  const archived = await zone();
  await run(db, 'UPDATE scan_zones SET archived_at=1 WHERE id=?', [archived]);
  expect((await create(foreign)).status).toBe(404);
  expect((await create(archived)).status).toBe(422);
  expect((await create(active, fixture.fake.admin())).status).toBe(403);
  const live = await fixture.parent('Live desk');
  const patch = (id: string, location: string, auth = headers) =>
    fixture.call(
      'PATCH',
      `/scanning-sessions/${id}`,
      {
        settings: { profileHistoryZoneId: location },
      },
      auth,
    );
  expect((await patch(live.id, active, fixture.fake.admin())).status).toBe(403);
  const session = ScanningSessionDetailSchema.parse(await (await create(active)).json());
  expect((await patch(session.id, foreign)).status).toBe(404);
  expect((await patch(session.id, archived)).status).toBe(422);
  const current = await fixture.call('GET', `/scanning-sessions/${session.id}`, undefined, headers);
  expect(await current.json()).toMatchObject({ settings: { profileHistoryZoneId: active } });
});
