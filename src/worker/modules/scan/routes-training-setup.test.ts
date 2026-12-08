import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg, makeUser } from '../../../../test/helpers/index.ts';
import { TrainingSetupStateSchema } from '../../../shared/contracts/scan-training-setup.ts';
import { clearSettingsCache } from '../settings/service.ts';
import { scanningSessionsFixture } from './scanning-sessions-test-fixtures.ts';
import { grantScanMembership } from './test-kit.ts';

const fixture = scanningSessionsFixture();
beforeAll(fixture.setup);

const save = (printed: boolean) => ({
  setup: {
    roles: ['scanner'],
    preset: 'gym',
    modulesOn: [],
    modulesOff: [],
    houseRules: ['No re-entry'],
    contacts: [],
    replacedRows: {},
    requirePractice: 'offer',
  },
  controls: {
    pieces: ['door_guide'],
    stations: { door: 2 },
    cards: {},
    paper: 'letter',
    cardStock: 'badge_insert',
    cover: 'panel',
    size: 'standard',
    motif: 'none',
  },
  printed,
});

describe('training setup', () => {
  it('is empty before a save, then keeps what was saved and the printed edition', async () => {
    const s = await fixture.parent('Training');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    const got = await fixture.call('GET', base);
    expect(await got.clone().text()).toContain('setup');
    const empty = TrainingSetupStateSchema.parse(await got.json());
    expect(empty.setup).toBeNull();

    const draft = await fixture.call('PUT', base, save(false));
    expect(draft.status).toBe(200);
    const drafted = TrainingSetupStateSchema.parse(await draft.json());
    expect(drafted.setup?.houseRules).toEqual(['No re-entry']);
    expect(drafted.setup?.printedEdition).toBeNull();
    expect(drafted.currentEdition).toBeNull();

    const printed = TrainingSetupStateSchema.parse(
      await (await fixture.call('PUT', base, save(true))).json(),
    );
    expect(printed.setup?.printedEdition).toBeTypeOf('string');
    expect(printed.currentEdition).toBe(printed.setup?.printedEdition);

    const kept = TrainingSetupStateSchema.parse(
      await (await fixture.call('PUT', base, save(false))).json(),
    );
    expect(kept.setup?.printedEdition).toBe(printed.currentEdition);
  });

  it('audits each save without the text of the setup', async () => {
    const s = await fixture.parent('Training audit');
    await fixture.call('PUT', `/scanning-sessions/${s.id}/training-setup`, save(true));
    const row = await fixture.kit.env.DB.prepare(
      "SELECT detail FROM audit_log WHERE target_id = ? AND action = 'scanning.training_setup_saved'",
    )
      .bind(s.id)
      .first<{ detail: string }>();
    expect(row?.detail).not.toContain('No re-entry');
    expect(JSON.parse(row?.detail ?? '{}')).toMatchObject({ preset: 'gym', printed: true });
  });

  it('answers another organization with 404 and a read-only member with GET only', async () => {
    const { kit, fake, call, parent } = fixture;
    const s = await parent('Training refusals');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    const foreign = await makeOrg(kit.fx);
    const outsider = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, foreign.id, outsider.id);
    const away = fake.user(outsider.id);
    for (const method of ['GET', 'PUT'])
      expect(
        (await call(method, base, method === 'PUT' ? save(false) : undefined, away)).status,
      ).toBe(404);

    const viewer = await makeUser(kit.fx);
    await grantScanMembership(kit.fx, kit.org.id, viewer.id, ['pass_operator']);
    const reader = fake.user(viewer.id);
    expect((await call('GET', base, undefined, reader)).status).toBe(200);
    expect((await call('PUT', base, save(false), reader)).status).toBe(403);
  });

  it('lets an org key read and save, but not mark printed, and refuses the other mode', async () => {
    const { kit, fake, call, parent } = fixture;
    const s = await parent('Training keys');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    fake.bindApiKeys(kit.env, kit.clock);
    const key = fake.apiKey({
      orgId: kit.org.id,
      scopes: ['scanning:write', 'scanning:manage', 'scan-setup:read'] as never,
    });
    const got = await call('GET', base, undefined, key);
    expect(got.status, await got.clone().text()).toBe(200);
    expect((await call('PUT', base, save(false), key)).status).toBe(200);
    expect((await call('PUT', base, save(true), key)).status).toBe(403);
    const audit = await kit.env.DB.prepare(
      "SELECT actor_type FROM audit_log WHERE target_id = ? AND action = 'scanning.training_setup_saved'",
    )
      .bind(s.id)
      .first<{ actor_type: string }>();
    expect(audit?.actor_type).toBe('api_key');

    const readOnly = fake.apiKey({ orgId: kit.org.id, scopes: ['scan-setup:read'] as never });
    expect((await call('GET', base, undefined, readOnly)).status).toBe(200);
    expect((await call('PUT', base, save(false), readOnly)).status).toBe(403);
    const foreign = await makeOrg(kit.fx);
    const away = fake.apiKey({
      orgId: foreign.id,
      scopes: ['scanning:write', 'scanning:manage', 'scan-setup:read'] as never,
    });
    expect((await call('GET', base, undefined, away)).status).toBe(404);
    expect((await call('PUT', base, save(false), away)).status).toBe(404);

    const test = fake.admin({ mode: 'test' });
    expect((await call('GET', base, undefined, test)).status).toBe(404);
    expect((await call('PUT', base, save(false), test)).status).toBe(404);
  });

  it('always lists the modules and roles with their states', async () => {
    const s = await fixture.parent('Training states');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    const got = TrainingSetupStateSchema.parse(await (await fixture.call('GET', base)).json());
    expect(got.modules.length).toBeGreaterThan(5);
    expect(got.roles.map((r) => r.id)).toContain('scanner');
    const tags = got.modules.find((m) => m.id === 'tags');
    expect(tags?.on).toBe(false);
  });

  it('hides Tags and Printed while the platform switches are off', async () => {
    const { kit } = fixture;
    const s = await fixture.parent('Training gates');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    const states = async () =>
      TrainingSetupStateSchema.parse(await (await fixture.call('GET', base)).json()).modules;
    const flip = async (key: string, on: boolean) => {
      await kit.env.DB.prepare(
        "INSERT INTO settings (scope, key, value, updated_at) VALUES ('platform', ?, ?, 1) ON CONFLICT(scope, key) DO UPDATE SET value = excluded.value",
      )
        .bind(key, JSON.stringify(on))
        .run();
      clearSettingsCache(kit.env.DB);
    };
    await flip('nfc.tagsEnabled', false);
    await flip('print.enabled', false);
    const off = await states();
    expect(off.some((m) => m.id === 'tags' || m.id === 'printed')).toBe(false);
    await flip('nfc.tagsEnabled', true);
    await flip('print.enabled', true);
    expect((await states()).some((m) => m.id === 'tags')).toBe(true);
  });

  it('still reads a saved setup of an archived session', async () => {
    const { kit, call, parent } = fixture;
    const s = await parent('Training archived');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    expect((await call('PUT', base, save(false))).status).toBe(200);
    await kit.env.DB.prepare("UPDATE scanning_sessions SET status = 'ended' WHERE id = ?")
      .bind(s.id)
      .run();
    expect((await call('POST', `/scanning-sessions/${s.id}/archive`)).status).toBe(200);
    expect((await call('GET', base)).status).toBe(200);
    expect((await call('PUT', base, save(false))).status).toBe(409);
  });

  it('prints the practice pack alone through the door-guide route', async () => {
    const { call, parent, fake, kit } = fixture;
    const s = await parent('Practice pack');
    const body = { ...save(false).controls, setup: save(false).setup, pieces: ['practice_pack'] };
    const tpl = await kit.scanTemplate('Practice gym', {
      actions: [{ id: 'check_in', label: 'Check in', kind: 'check_in' }],
    });
    await kit.env.DB.prepare('UPDATE scanning_sessions SET accepts = ? WHERE id = ?')
      .bind(JSON.stringify({ templateIds: [tpl] }), s.id)
      .run();
    const staffId = 'staff-practice';
    await kit.env.DB.prepare(
      "INSERT INTO scan_staff (id,org_id,name,role,pin_hash,pin_set_at,created_at,updated_at) VALUES (?,?,'Kai','door','x',1,1,1)",
    )
      .bind(staffId, kit.org.id)
      .run();
    const made = await call(
      'POST',
      '/scan-practice/kits',
      { sessionId: s.id, staffId },
      fake.admin({ mode: 'test' }),
    );
    expect(made.status, await made.clone().text()).toBe(200);
    const res = await call('POST', `/scanning-sessions/${s.id}/staff-kit/door-guide`, body);
    expect(res.status, await res.clone().text()).toBe(200);
  });
  it('gives the session facts only when asked, with no Lobby paired', async () => {
    const s = await fixture.parent('Training facts');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    const plain = TrainingSetupStateSchema.parse(await (await fixture.call('GET', base)).json());
    expect(plain.facts).toBeUndefined();
    const asked = TrainingSetupStateSchema.parse(
      await (await fixture.call('GET', `${base}?facts=1`)).json(),
    );
    expect(asked.facts?.lobby).toBe(false);
    expect(Array.isArray(asked.facts?.signals)).toBe(true);
  });

  it('refuses a setup with repeated or too many roles and modules', async () => {
    const s = await fixture.parent('Training bounds');
    const base = `/scanning-sessions/${s.id}/training-setup`;
    const body = save(false);
    const bad = (setup: object) =>
      fixture.call('PUT', base, { ...body, setup: { ...body.setup, ...setup } });
    expect((await bad({ roles: ['scanner', 'scanner'] })).status).toBe(422);
    expect((await bad({ modulesOn: ['pickup', 'pickup'] })).status).toBe(422);
    expect((await bad({ modulesOn: ['pickup'], modulesOff: ['pickup'] })).status).toBe(422);
    const pieces = await fixture.call('PUT', base, {
      ...body,
      controls: { ...body.controls, pieces: ['door_guide', 'door_guide'] },
    });
    expect(pieces.status).toBe(422);
  });
});
