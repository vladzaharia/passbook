import { beforeAll, describe, expect, it } from 'vitest';
import { makeOrg } from '../../../../test/helpers/index.ts';
import { listConnections } from './repo-list.ts';
import { createDemo, type Kit, makeKit } from './test-kit.ts';

let kit: Kit;
beforeAll(async () => {
  kit = await makeKit();
});

describe('listConnections org scope', () => {
  it('requires orgId in the type and returns only that organization', async () => {
    const other = await makeOrg(kit);
    const own = await createDemo(kit);
    await createDemo(kit, { orgId: other.id });
    const rows = await listConnections(kit.env.DB, { orgId: kit.org.id, limit: 10 });
    expect(rows.map((r) => r.id)).toEqual([own.id]);
  });

  it('never returns another organization when the scope is missing at runtime', async () => {
    await createDemo(kit);
    // @ts-expect-error orgId is required
    await expect(listConnections(kit.env.DB, { limit: 10 })).rejects.toThrow();
  });
});
