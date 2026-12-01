// MI1-8c: an object stays under the issuer it was made under; a pass moved to another brand is issued under that
// brand's issuer; callbacks reach brand and org objects.
import { env } from 'cloudflare:workers';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { readGoogleCallbackVerification } from './account-service.ts';
import { brandWorld } from './brand-world-test-fixtures.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { retireManagedIssuer } from './google-managed-service.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { brandRouteSql, releaseBrandId } from './repo-brand-route.ts';

let undo: () => void;
let w: Awaited<ReturnType<typeof brandWorld>>;
beforeAll(async () => {
  undo = setWalletProvidersEnabledForTest(true);
  w = await brandWorld();
}, 60_000);
afterAll(() => {
  undo();
  setManagedDeps();
});

describe('brand world', () => {
  it('builds a brand issuer and a released object under it', async () => {
    const brand = await w.addBrand('bw-a');
    const issued = await w.issue('bw-a', brand);
    expect(issued.seeded.objectId.startsWith(`${issued.verification.issuerId}.`)).toBe(true);
    const row = await first<{ a: string }>(
      env.DB,
      'SELECT account_id AS a FROM wallet_provider_instances WHERE id = ?',
      [issued.seeded.instanceId],
    );
    expect(row?.a).toBe(brand.id);
  });

  it('keeps an object under its brand issuer while the other brands change', async () => {
    const a = await w.addBrand('bw-keep-a');
    const issued = await w.issue('bw-keep-a', a);
    const b = await w.addBrand('bw-keep-b');
    const credential = await first<{ id: string }>(
      env.DB,
      'SELECT id FROM wallet_credentials WHERE org_id = ? AND brand_id = ? AND revoked_at IS NULL',
      [w.orgId, 'bw-keep-b'],
    );
    await retireManagedIssuer(w.f.kit.ctx, w.org.auth, w.orgId, credential?.id ?? '');
    await run(env.DB, "UPDATE brands SET name = 'Renamed', revision = revision + 1 WHERE id = ?", [
      'bw-keep-b',
    ]);
    const row = await first<{ a: string }>(
      env.DB,
      'SELECT account_id AS a FROM wallet_provider_instances WHERE id = ?',
      [issued.seeded.instanceId],
    );
    expect(row?.a).toBe(a.id);
    const still = await readGoogleCallbackVerification(w.f.kit.ctx, {
      orgId: w.orgId,
      mode: 'live',
      accountId: a.id,
      accountRevision: a.revision,
    });
    expect(still?.issuerId).toBe(issued.verification.issuerId);
    expect(b.id).not.toBe(a.id);
  });

  it('issues the pass moved to another brand under the target brand issuer', async () => {
    const a = await w.addBrand('bw-mv-a');
    const b = await w.addBrand('bw-mv-b');
    const old = await w.issue('bw-mv-a', a);
    // A brand cannot change on a pass: the move makes a replacement pass under the target brand.
    const next = await w.issue('bw-mv-b', b);
    const scope = { orgId: w.orgId, mode: 'live' as const, provider: 'google' as const };
    expect(await releaseBrandId(env.DB, scope, 'bw-mv-b')).toBe('bw-mv-b');
    const routes = (account: string, pass: string) =>
      first<{ ok: number }>(
        env.DB,
        `SELECT ${brandRouteSql('i')} AS ok FROM (SELECT ? AS account_id, ? AS pass_id) i`,
        [account, pass],
      );
    expect((await routes(b.id, next.pass.id))?.ok).toBe(1);
    expect((await routes(a.id, next.pass.id))?.ok).toBe(0);
    expect(next.verification.issuerId).not.toBe(old.verification.issuerId);
    expect(next.seeded.objectId.startsWith(`${next.verification.issuerId}.`)).toBe(true);
    expect(old.seeded.objectId.startsWith(`${old.verification.issuerId}.`)).toBe(true);
  });
});
