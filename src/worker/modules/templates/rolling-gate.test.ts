import { beforeAll, describe, expect, it } from 'vitest';
import { expectProblem } from '../../../../test/helpers/denial.ts';
import { run } from '../../platform/db.ts';
import { type BlueprintKit, blueprintKit } from './blueprint-test-fixtures.ts';
import { versionFeatures } from './version-features.ts';

const STORE = 'baked:starter-store-card';
let kit: BlueprintKit;

beforeAll(async () => {
  kit = await blueprintKit();
  (kit.env as unknown as Record<string, unknown>).RL_TEMPLATE_UPLOAD = {
    limit: async () => ({ success: true }),
  };
});

const setRolling = (on: boolean) =>
  run(
    kit.env.DB,
    'INSERT OR REPLACE INTO org_entitlement_overrides (org_id, key, value, updated_at) VALUES (?, ?, ?, ?)',
    [kit.org.id, 'passes.rolling', on ? '1' : '0', kit.clock.now()],
  );

async function use(name: string) {
  const res = await kit.post(`/${STORE}/use`, { orgId: kit.org.id, name });
  expect(res.status).toBe(201);
  const body = (await res.json()) as { id: string; versions: { version: string }[] };
  return { id: body.id, version: body.versions[0]?.version ?? '' };
}

const save = (
  id: string,
  baseVersion: string,
  ops: unknown[],
  headers?: Record<string, string>,
) => {
  kit.clock.advance(1000);
  return kit.post(`/${id}/ops`, { baseVersion, ops }, headers);
};
async function savedVersion(res: Response) {
  expect(res.status).toBe(200);
  return ((await res.json()) as { version: string }).version;
}
const rolling = (interval: number | null) => ({ op: 'scan-rolling', interval });
const meta = (description: string) => ({ op: 'meta', name: 'Rolling Card', description });

describe('saving scan.rolling needs passes.rolling', () => {
  it('refuses a new rolling setting in Live without the entitlement', async () => {
    await setRolling(false);
    const t = await use('No Rolling');
    await expectProblem(await save(t.id, t.version, [rolling(300)]), 403, 'FEATURE_NOT_INCLUDED');
  });

  it('saves it with the entitlement, and keeps an unchanged one after a downgrade', async () => {
    await setRolling(true);
    const t = await use('Rolling Card');
    const saved = await savedVersion(await save(t.id, t.version, [rolling(300)]));
    await setRolling(false);
    const same = await savedVersion(await save(t.id, saved, [meta('Same interval')]));
    await expectProblem(await save(t.id, same, [rolling(60)]), 403, 'FEATURE_NOT_INCLUDED');
    expect((await save(t.id, same, [rolling(null)])).status).toBe(200);
  });

  it('waives the plan gate in Test mode', async () => {
    await setRolling(false);
    const t = await use('Test Rolling');
    const test = { ...kit.admin, 'x-passbook-mode': 'test' };
    expect((await save(t.id, t.version, [rolling(300)], test)).status).toBe(200);
  });

  it('compares an unchanged setting with the head as well as the parent', async () => {
    await setRolling(true);
    const t = await use('Old Parent');
    const withRolling = await savedVersion(await save(t.id, t.version, [rolling(300)]));
    const dropped = await savedVersion(
      await save(t.id, withRolling, [rolling(null), meta('Dropped')]),
    );
    const old = (await (await kit.call(`/${t.id}/versions/${withRolling}`)).json()) as {
      passJson: Record<string, unknown>;
      manifest: Record<string, unknown>;
      assets: { name: string; sha1: string }[];
    };
    await setRolling(false);
    kit.clock.advance(1000);
    const fromOld = await kit.post(`/${t.id}/versions`, {
      passJson: { ...old.passJson, description: 'From an old parent' },
      manifest: old.manifest,
      assets: old.assets.map((a) => ({ name: a.name, sha1: a.sha1 })),
      parentVersion: withRolling,
    });
    await expectProblem(fromOld, 403, 'FEATURE_NOT_INCLUDED');
    expect((await save(t.id, dropped, [meta('Head')])).status).toBe(200);
  });

  it('is re-checked when a version goes Live', () => {
    const manifest = { scan: { actions: [], rolling: { interval: 300 } } };
    expect(versionFeatures({ manifest, passJson: {} })).toContainEqual({ key: 'passes.rolling' });
    expect(versionFeatures({ manifest: { scan: { actions: [] } }, passJson: {} })).toEqual([]);
  });
});
