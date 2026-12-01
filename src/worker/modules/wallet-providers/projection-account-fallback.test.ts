// R9: an instance keeps the newest approved release of its own account after a re-release binds another account.
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { getApprovedProjection } from './projection-service.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { projectionReleaseBindingValid } from './repo-projection.ts';
import { dropInsertGuards, seedInstance } from './wallet-roundtrip-test-fixtures.ts';

beforeAll(() => {
  setWalletProvidersEnabledForTest(true);
});

const accountOf = async (orgId: string, provider: string) => {
  const row = await first<{ id: string; revision: number }>(
    env.DB,
    "SELECT id, revision FROM wallet_provider_accounts WHERE org_id = ? AND provider = ? AND mode = 'live'",
    [orgId, provider],
  );
  if (!row) throw new Error(`no ${provider} account`);
  return row;
};

/** A real approved Samsung release on the Samsung account, then a newer head bound to the org's Google account. */
async function movedHead() {
  const f = await setupWalletOfferKit({ google: 'configured', samsung: 'published' });
  const { pass } = f;
  const samsung = await accountOf(pass.orgId, 'samsung');
  const other = await accountOf(pass.orgId, 'google');
  const first1 = await first<{ candidateId: string }>(
    env.DB,
    'SELECT candidate_id AS candidateId FROM template_releases WHERE id = ?',
    [f.samsungRelease?.id ?? ''],
  );
  if (!first1) throw new Error('release');
  await dropInsertGuards(env.DB);
  const head = await seedInstance(
    f,
    pass,
    { accountId: other.id, revision: other.revision },
    null,
    2,
    'samsung',
  );
  // The seeded head reads as a real candidate: the projection and pins of the first release, bound to the other account.
  await run(
    env.DB,
    `UPDATE template_candidates SET (projection_json, provider_identity_hash, source_release_generation,
       source_release_hash, provider_account_epoch, version_author_id) =
      (SELECT projection_json, provider_identity_hash, source_release_generation, source_release_hash,
        provider_account_epoch, version_author_id FROM template_candidates WHERE id = ?)
     WHERE id = (SELECT candidate_id FROM template_releases WHERE id = ?)`,
    [first1.candidateId, head.releaseId],
  );
  const lookup = {
    orgId: pass.orgId,
    mode: pass.mode,
    provider: 'samsung' as const,
    templateId: pass.templateId,
    templateVersion: pass.templateVersion,
    appleReleaseId: pass.releaseId ?? '',
  };
  return { f, samsung, other, head, lookup };
}

describe('getApprovedProjection with an account', () => {
  it('falls back to the newest approved release of that account when the head is bound to another', async () => {
    const w = await movedHead();
    const own = await getApprovedProjection(w.f.kit.ctx, { ...w.lookup, accountId: w.samsung.id });
    expect(own?.release.id).toBe(w.f.samsungRelease?.id);
    expect(own?.release.generation).toBe(1);
  });

  it('never crosses accounts: an account with no release of its own gets none', async () => {
    const w = await movedHead();
    const stranger = await getApprovedProjection(w.f.kit.ctx, { ...w.lookup, accountId: 'nobody' });
    expect(stranger).toBeNull();
  });

  it('the head is not served to an account it is not bound to', async () => {
    const w = await movedHead();
    const own = await getApprovedProjection(w.f.kit.ctx, { ...w.lookup, accountId: w.samsung.id });
    expect(own?.release.id).not.toBe(w.head.releaseId);
  });

  it('the database binds a superseded release to its own account, not only the TypeScript check', async () => {
    const w = await movedHead();
    const binding = (accountId: string) =>
      projectionReleaseBindingValid(env.DB, {
        releaseId: w.f.samsungRelease?.id ?? '',
        orgId: w.lookup.orgId,
        mode: w.lookup.mode,
        provider: 'samsung',
        templateId: w.lookup.templateId,
        version: w.lookup.templateVersion,
        sourceReleaseId: w.lookup.appleReleaseId,
        now: Date.now(),
        supersededAccountId: accountId,
      });
    expect(await binding(w.samsung.id)).toBe(true);
    expect(await binding(w.other.id)).toBe(false);
  });
});
