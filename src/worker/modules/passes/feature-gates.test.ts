import { beforeAll, describe, expect, it } from 'vitest';
import { makeTemplate, refusedWhen } from '../../../../test/helpers/index.ts';
import { InMemoryTemplateRegistry } from '../../../passkit/template/in-memory-registry.ts';
import { all, run } from '../../platform/db.ts';
import { jobCtxOf } from '../delivery/delivery-test-fixtures.ts';
import { ICON_PNG, type Kit, setupKit } from './pass-test-fixtures.ts';
import { updatePass } from './service.ts';

let kit: Kit;

beforeAll(async () => {
  kit = await setupKit({
    template: (id) => {
      const base = makeTemplate({ id });
      const registry = new InMemoryTemplateRegistry();
      const resolved = registry.add({
        id,
        manifest: base.resolved.manifest,
        passJson: {
          ...base.resolved.passJson,
          locations: [{ latitude: 47.6, longitude: -122.3 }],
          beacons: [{ proximityUUID: '8DEEFBB9-F738-4297-8040-96668BB44281' }],
        },
        assets: { 'icon.png': ICON_PNG },
      });
      return { resolved, registry };
    },
  });
});

const set = (key: string, value: unknown) =>
  run(
    kit.env.DB,
    'INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, 1)',
    [kit.org.id, key, JSON.stringify(value)],
  );
const allOn = async () => {
  await set('passes.locations', 1);
  await set('passes.beacons', 1);
  await set('templates.stylesBlocked', []);
};

describe('pass feature gates on create', () => {
  it('creates in Live when the plan has every feature the pass uses', async () => {
    await allOn();
    expect(await refusedWhen(() => kit.pass())).toBeNull();
  });

  it.each([
    ['passes.locations', 0],
    ['passes.beacons', 0],
    ['templates.stylesBlocked', ['generic']],
  ])('refuses in Live without %s, and creates in Test', async (key, value) => {
    await allOn();
    await set(key, value);
    expect(await refusedWhen(() => kit.pass())).toMatchObject({
      status: 403,
      code: 'FEATURE_NOT_INCLUDED',
    });
    expect(await refusedWhen(() => kit.pass({ mode: 'test' }))).toBeNull();
  });

  it('an existing pass keeps updating after a downgrade', async () => {
    await allOn();
    const pass = await kit.pass();
    await set('passes.locations', 0);
    await set('passes.beacons', 0);
    await set('templates.stylesBlocked', ['generic']);
    const admin = { type: 'user', id: 'admin-1' } as const;
    const updated = await updatePass(
      jobCtxOf(kit),
      admin,
      pass.id,
      { input: { memberName: 'Renamed' } },
      { scope: kit.org.id },
    );
    expect(updated).toBeTruthy();
  });

  it('a Test org with no row for the key is refused', async () => {
    await allOn();
    const overrides = await all<{ key: string; value: string }>(
      kit.env.DB,
      'SELECT key, value FROM org_entitlement_overrides WHERE org_id = ?',
      [kit.org.id],
    );
    await run(kit.env.DB, 'DELETE FROM org_entitlement_overrides WHERE org_id = ?', [kit.org.id]);
    const rows = await all<{ preset: string; key: string; value: string }>(
      kit.env.DB,
      "SELECT preset, key, value FROM entitlement_presets WHERE key = 'passes.beacons'",
    );
    await run(kit.env.DB, "DELETE FROM entitlement_presets WHERE key = 'passes.beacons'");
    try {
      expect(await refusedWhen(() => kit.pass({ mode: 'test' }))).toMatchObject({
        code: 'FEATURE_NOT_INCLUDED',
        status: 403,
      });
    } finally {
      for (const o of overrides)
        await run(
          kit.env.DB,
          'INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, 1)',
          [kit.org.id, o.key, o.value],
        );
      for (const r of rows)
        await run(
          kit.env.DB,
          'INSERT OR REPLACE INTO entitlement_presets (preset, key, value) VALUES (?, ?, ?)',
          [r.preset, r.key, r.value],
        );
    }
  });
});
