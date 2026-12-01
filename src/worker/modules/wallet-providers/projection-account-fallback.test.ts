// R9: an instance keeps the newest approved release of its own account after a re-release binds another account.
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { getApprovedProjection } from './projection-service.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { pinnedKeysetSql } from './repo-keyset-pin.ts';
import {
  projectionReleaseBindingPredicateSql,
  projectionReleaseBindingValid,
} from './repo-projection.ts';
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

type Lookup = Awaited<ReturnType<typeof movedHead>>['lookup'];

/** The instance proof's release term (M4): `account` is the stored instance's account, null for a new one. */
async function fence(lookup: Lookup, releaseId: string, account: string | null | false) {
  const predicate = projectionReleaseBindingPredicateSql({
    ...(account === false ? {} : { instanceAccountSql: 'requested.account_id' }),
    releaseIdSql: 'requested.release_id',
    orgIdSql: 'requested.org_id',
    modeSql: 'requested.mode',
    providerSql: "'samsung'",
    templateIdSql: 'requested.template_id',
    versionSql: 'requested.version',
    sourceReleaseIdSql: 'requested.source_id',
    nowSql: 'requested.now_ms',
    credentialKeysetCommitmentSql: pinnedKeysetSql,
  });
  const row = await first<{ ok: number }>(
    env.DB,
    `SELECT 1 AS ok FROM (SELECT ? AS release_id, ? AS org_id, ? AS mode, ? AS template_id, ? AS version,
      ? AS source_id, ? AS now_ms, ? AS account_id) requested WHERE ${predicate}`,
    [
      releaseId,
      lookup.orgId,
      lookup.mode,
      lookup.templateId,
      lookup.templateVersion,
      lookup.appleReleaseId,
      Date.now(),
      account || null,
    ],
  );
  return row !== null;
}
const headOnly = (lookup: Lookup, releaseId: string) => fence(lookup, releaseId, false);

describe('M4: the instance proof keeps an issued instance on its own account', () => {
  it('an existing instance on a superseded account keeps its own release', async () => {
    const w = await movedHead();
    const own = w.f.samsungRelease?.id ?? '';
    expect(await headOnly(w.lookup, own)).toBe(false);
    expect(await fence(w.lookup, own, w.samsung.id)).toBe(true);
  });

  it('a new instance gets the head only: no superseded release without an account of its own', async () => {
    const w = await movedHead();
    expect(await fence(w.lookup, w.f.samsungRelease?.id ?? '', null)).toBe(false);
    const fresh = await getApprovedProjection(w.f.kit.ctx, w.lookup);
    expect(fresh?.release.id).not.toBe(w.f.samsungRelease?.id);
  });

  it('refuses a superseded release to an instance on another account', async () => {
    const w = await movedHead();
    const own = w.f.samsungRelease?.id ?? '';
    expect(await fence(w.lookup, own, w.other.id)).toBe(false);
    expect(await fence(w.lookup, own, 'nobody')).toBe(false);
  });

  it('leaves the head path unchanged, and refuses an older release while the head is on the same account', async () => {
    const f = await setupWalletOfferKit({ google: 'configured', samsung: 'published' });
    const samsung = await accountOf(f.pass.orgId, 'samsung');
    const other = await accountOf(f.pass.orgId, 'google');
    const lookup: Lookup = {
      orgId: f.pass.orgId,
      mode: f.pass.mode,
      provider: 'samsung',
      templateId: f.pass.templateId,
      templateVersion: f.pass.templateVersion,
      appleReleaseId: f.pass.releaseId ?? '',
    };
    const head = f.samsungRelease?.id ?? '';
    expect(await headOnly(lookup, head)).toBe(true);
    for (const account of [samsung.id, other.id, null])
      expect(await fence(lookup, head, account)).toBe(true);
    // A newer release on the same account becomes the head: the older one is no longer accepted.
    await dropInsertGuards(env.DB);
    await seedInstance(
      f,
      f.pass,
      { accountId: samsung.id, revision: samsung.revision },
      null,
      2,
      'samsung',
    );
    expect(await headOnly(lookup, head)).toBe(false);
    for (const account of [samsung.id, other.id, null])
      expect(await fence(lookup, head, account)).toBe(false);
  });
});
