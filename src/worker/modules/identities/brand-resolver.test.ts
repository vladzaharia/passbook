import { afterEach, describe, expect, it, vi } from 'vitest';
import { run } from '../../platform/db.ts';
import { type Harness, harness } from '../../workflows/identity-provision-test-fixtures.ts';
import { getIdentityRow } from './repo.ts';
import { createIdentityResolver } from './resolver.ts';
import { startProvision } from './run-start.ts';

const DAY = 86_400_000;

afterEach(() => vi.restoreAllMocks());

async function setup(slug: string) {
  const h: Harness = await harness(slug);
  const { runId } = await startProvision(h.kit.ctx, { orgId: h.org.id, createdBy: null });
  await h.start(runId);
  const db = h.env.DB;
  const orgRow = await db
    .prepare('SELECT id FROM signing_identities WHERE org_id = ?')
    .bind(h.org.id)
    .first<{ id: string }>();
  const orgIdentity = await getIdentityRow(db, orgRow?.id ?? '');
  if (!orgIdentity) throw new Error('not provisioned');
  await run(db, 'UPDATE orgs SET default_identity_id = ? WHERE id = ?', [orgIdentity.id, h.org.id]);
  await run(
    db,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES ('b1', ?, 'Kids', '{}', 'active', 1, 1, 1)`,
    [h.org.id],
  );
  // The brand's own ID: a copy of the org's row under another pass type.
  await run(
    db,
    `INSERT INTO signing_identities
       (id, org_id, label, pass_type_identifier, team_identifier, source, is_default, created_at, provenance,
        rotation, cert_pem, brand_id, not_after, key_cipher, key_nonce, key_version, issuing)
     SELECT 'brand-id', org_id, 'Kids', 'pass.test.kids', team_identifier, source, 0, created_at, provenance,
        rotation, cert_pem, 'b1', not_after, key_cipher, key_nonce, key_version, 1
     FROM signing_identities WHERE id = ?`,
    [orgIdentity.id],
  );
  return { h, orgIdentity };
}

describe('brand-first resolver order', () => {
  it('signs a brand pass with the brand ID, and an org pass with the org ID', async () => {
    const { h, orgIdentity } = await setup('brand-order');
    const resolver = createIdentityResolver(h.env);
    const now = h.kit.clock.now();
    expect((await resolver.forOrg(h.org.id, null, now, { brandId: 'b1' })).id).toBe('brand-id');
    expect((await resolver.forOrg(h.org.id, null, now)).id).toBe(orgIdentity.id);
  });

  it('refuses IDENTITY_EXPIRED for an expired brand ID instead of using the org ID', async () => {
    const { h } = await setup('brand-expired');
    await run(h.env.DB, "UPDATE signing_identities SET not_after = ? WHERE id = 'brand-id'", [
      h.kit.clock.now() - DAY,
    ]);
    const resolver = createIdentityResolver(h.env);
    await expect(
      resolver.forOrg(h.org.id, null, h.kit.clock.now(), { brandId: 'b1' }),
    ).rejects.toMatchObject({ code: 'IDENTITY_EXPIRED' });
  });

  it('falls through to the org ID when the brand ID is retired', async () => {
    const { h, orgIdentity } = await setup('brand-retired');
    await run(
      h.env.DB,
      "UPDATE signing_identities SET retired_at = 1, issuing = 0 WHERE id = 'brand-id'",
    );
    const resolver = createIdentityResolver(h.env);
    const got = await resolver.forOrg(h.org.id, null, h.kit.clock.now(), { brandId: 'b1' });
    expect(got.id).toBe(orgIdentity.id);
  });
});
