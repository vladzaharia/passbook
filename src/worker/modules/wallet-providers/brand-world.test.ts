// MI1-8c: an object stays under the issuer it was made under; a pass moved to another brand is issued under that
// brand's issuer; callbacks reach brand and org objects.
import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { first } from '../../platform/db.ts';
import { brandWorld } from './brand-world-test-fixtures.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';

let undo: () => void;
beforeAll(() => {
  undo = setWalletProvidersEnabledForTest(true);
}, 30_000);
afterAll(() => {
  undo();
  setManagedDeps();
});

describe('brand world', () => {
  it('builds a brand issuer and a released object under it', async () => {
    const w = await brandWorld();
    const brand = await w.addBrand('bw-a');
    const issued = await w.issue('bw-a', brand, 1);
    expect(issued.seeded.objectId.startsWith(`${issued.verification.issuerId}.`)).toBe(true);
    const row = await first<{ a: string }>(
      env.DB,
      'SELECT account_id AS a FROM wallet_provider_instances WHERE id = ?',
      [issued.seeded.instanceId],
    );
    expect(row?.a).toBe(brand.id);
  });
});
