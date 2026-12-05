import { beforeAll, describe, expect, it } from 'vitest';
import { capabilityOf, releasedVersion } from '../channels/repo.ts';
import { sourceBlueprintAssets } from '../passes/repo-blueprint-art.ts';
import { type Api, setupApi } from '../webhooks/api-test-fixtures.ts';
import { seedTemplate } from './pass-setup-test-fixtures.ts';
import { capabilitiesOf, releasedVersionsOf, sourceAssetsOf } from './repo-pass-setup-batch.ts';

let api: Api;
let orgId: string;
beforeAll(async () => {
  api = await setupApi();
  orgId = api.rig.orgId;
});

/** Counts the statements a callback sends to D1. */
async function counted<T>(
  fn: (db: D1Database) => Promise<T>,
): Promise<{ value: T; calls: number }> {
  let calls = 0;
  const real = api.rig.db;
  const db = new Proxy(real, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql: string) => {
          calls += 1;
          return target.prepare(sql);
        };
      }
      const v = Reflect.get(target, prop);
      return typeof v === 'function' ? v.bind(target) : v;
    },
  });
  return { value: await fn(db), calls };
}

describe('pass-setup batched reads', () => {
  for (const n of [0, 1, 7]) {
    it(`match the per-template reads for ${n} templates, in a constant number of statements`, async () => {
      const ids = Array.from({ length: n }, (_, i) => `bt-${n}-${i}`);
      for (const [i, id] of ids.entries())
        await seedTemplate(api, orgId, id, {
          manifest:
            i % 2 ? { wallets: { google: { type: 'off' } }, channels: { samsung: 'off' } } : {},
        });
      const db = api.rig.db;
      const pairs = ids.map((id) => ({ id, version: 'v1' as string | null }));
      const batched = await counted(async (d) => {
        const released = await releasedVersionsOf(d, orgId, 'live', ids);
        const caps = await capabilitiesOf(d, orgId, pairs);
        const sources = await sourceAssetsOf(d, orgId, ids);
        return { released, caps, sources };
      });
      expect(batched.calls).toBeLessThanOrEqual(3);
      for (const id of ids) {
        const one = await releasedVersion(db, id, orgId, 'live');
        expect(batched.value.released.get(id) ?? null).toBe(one);
        expect(batched.value.caps.get(id)).toEqual(await capabilityOf(db, id, 'v1'));
        expect(batched.value.sources.get(id) ?? []).toEqual(await sourceBlueprintAssets(db, id));
      }
    });
  }

  it('never reads another organization’s templates', async () => {
    await seedTemplate(api, orgId, 'bt-mine');
    const other = await api.otherOrg();
    expect((await releasedVersionsOf(api.rig.db, other, 'live', ['bt-mine'])).size).toBe(0);
    const caps = await capabilitiesOf(api.rig.db, other, [{ id: 'bt-mine', version: 'v1' }]);
    expect(caps.get('bt-mine')).toEqual(await capabilityOf(api.rig.db, 'bt-none', null));
    expect((await sourceAssetsOf(api.rig.db, other, ['bt-mine'])).size).toBe(0);
  });
});
