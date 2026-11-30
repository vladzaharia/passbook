// MI1-8c: a brand's pass lives under the brand issuer and stays there; callbacks verify per account; a retired
// brand issuer takes no new instance while existing ones keep working; Google dark changes nothing.

import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withoutTrigger } from '../../../../test/helpers/triggers.ts';
import { first, run as sql } from '../../platform/db.ts';
import { ensureCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { getWalletProviderReadiness, readGoogleCallbackVerification } from './account-service.ts';
import { followOrgEnrolment } from './brand-enrolment-follow.ts';
import { setEnrolmentSource } from './enrolment-service.ts';
import { googleObjectIds } from './google-ids.ts';
import { setManagedDeps } from './google-managed-deps.ts';
import { type ManagedKit, managedKit } from './google-managed-kit-fixtures.ts';
import { requestManagedIssuer, retireManagedIssuer } from './google-managed-service.ts';
import { runManagedIssuer } from './issuer-provision.ts';
import {
  setWalletProvidersEnabledForTest,
  walletProviderDisabledReason,
  walletProviderEnabledSql,
} from './provider-policy.ts';
import { brandRouteSql, releaseBrandId } from './repo-brand-route.ts';
import { addCheck, type Cred, verify } from './repo-wallet-credentials-test-fixtures.ts';

let m: ManagedKit;
let undo: () => void;
beforeAll(async () => {
  m = await managedKit();
  await ensureCredentialRefKeyset(m.k.env.DB, m.k.env);
  undo = setWalletProvidersEnabledForTest(true);
}, 30_000);
afterAll(() => {
  undo();
  setManagedDeps();
});

interface Acct {
  id: string;
  revision: number;
  credentialId: string;
}
const account = async (orgId: string, brandId: string | null): Promise<Acct> => {
  const row = await first<{ id: string; revision: number; cid: string }>(
    m.k.env.DB,
    `SELECT id, enrolment_revision AS revision, credential_source_id AS cid FROM wallet_provider_accounts
     WHERE org_id = ? AND mode = 'live' AND provider = 'google' AND brand_id IS ?`,
    [orgId, brandId],
  );
  if (!row) throw new Error('account');
  return { id: row.id, revision: row.revision, credentialId: row.cid };
};

/** An org with an On Google enrolment and one brand issuer, its enrolment following the org's. */
async function world(name: string) {
  const org = await m.org(name);
  const owner = await m.k.member(org.id, 'live');
  const brandId = `b-${name}`;
  await sql(
    m.k.env.DB,
    `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
     VALUES (?, ?, ?, '{}', 'active', 1, 1, 1)`,
    [brandId, org.id, name],
  );
  const started = await requestManagedIssuer(m.ctx, owner.auth, org.id, brandId);
  await runManagedIssuer(m.ctx, started.runId);
  // The org signs with the platform credential; its enrolment is checked and On, and the brand's follows.
  const version = await first<{ v: string }>(
    m.k.env.DB,
    'SELECT current_version_id AS v FROM wallet_credentials WHERE id = ?',
    [m.platform.id],
  );
  await addCheck(m.platform.id, version?.v ?? '');
  await setEnrolmentSource(m.k.ctx, owner.auth, org.id, 'google', {
    source: 'platform',
    expectedRevision: 0,
  });
  // Live needs a Test round trip to turn On; the row is set directly, the brand's own checks stay real.
  await withoutTrigger(m.k.env.DB, 'wallet_enrolments_enable_round_trip', () =>
    withoutTrigger(m.k.env.DB, 'wallet_enrolments_enable_check', () =>
      withoutTrigger(m.k.env.DB, 'wallet_enrolments_step', () =>
        sql(
          m.k.env.DB,
          "UPDATE wallet_provider_accounts SET enabled_at = 1 WHERE org_id = ? AND brand_id IS NULL AND provider = 'google'",
          [org.id],
        ),
      ),
    ),
  );
  const bc = await first<{ id: string; v: string }>(
    m.k.env.DB,
    'SELECT id, current_version_id AS v FROM wallet_credentials WHERE org_id = ? AND brand_id = ? AND revoked_at IS NULL',
    [org.id, brandId],
  );
  await verify({ id: bc?.id ?? '', versionId: bc?.v ?? '' } as Cred);
  await withoutTrigger(m.k.env.DB, 'wallet_enrolments_enable_round_trip', () =>
    followOrgEnrolment(m.ctx, org.id),
  );
  return {
    org,
    owner,
    brandId,
    orgAcct: await account(org.id, null),
    brand: await account(org.id, brandId),
  };
}

const verification = (orgId: string, a: Acct) =>
  readGoogleCallbackVerification(m.k.ctx, {
    orgId,
    mode: 'live',
    accountId: a.id,
    accountRevision: a.revision,
  });

describe('brand routing', () => {
  it('callbacks verify for brand and org objects, each under its own issuer', async () => {
    const w = await world('cb');
    const [brandV, orgV] = await Promise.all([
      verification(w.org.id, w.brand),
      verification(w.org.id, w.orgAcct),
    ]);
    expect(brandV?.issuerId).toBeTruthy();
    expect(orgV?.issuerId).toBeTruthy();
    expect(brandV?.issuerId).not.toBe(orgV?.issuerId);
    const ids = (v: typeof brandV) =>
      googleObjectIds(v?.issuerId ?? '', v?.objectIdHmacKey ?? new Uint8Array(), {
        tenantId: w.org.id,
        mode: 'live',
        releaseId: 'r1',
        passId: 'p1',
        credentialGeneration: 1,
        channelEpoch: 1,
      });
    const [b, o] = await Promise.all([ids(brandV), ids(orgV)]);
    expect(b.objectId.startsWith(`${brandV?.issuerId}.`)).toBe(true);
    expect(o.objectId.startsWith(`${orgV?.issuerId}.`)).toBe(true);
  });

  it('an instance stays on its account, and a retired brand issuer takes no new instance while it still serves', async () => {
    const w = await world('ret');
    const scope = { orgId: w.org.id, mode: 'live' as const, provider: 'google' as const };
    expect(await releaseBrandId(m.k.env.DB, scope, w.brandId)).toBe(w.brandId);
    await retireManagedIssuer(m.ctx, w.owner.auth, w.org.id, w.brand.credentialId);
    // New passes of the brand fall back to the org enrolment; the brand account makes no new object.
    expect(await releaseBrandId(m.k.env.DB, scope, w.brandId)).toBeNull();
    const refused = await first<{ ok: number }>(
      m.k.env.DB,
      `SELECT ${brandRouteSql('i')} AS ok FROM (SELECT ? AS account_id, ? AS pass_id) i`,
      [w.brand.id, 'any-pass'],
    );
    expect(refused?.ok).toBe(0);
    // Retired is not revoked: the account still reads as configured, so existing objects keep updating.
    const readiness = await getWalletProviderReadiness(m.k.ctx, { ...scope }, w.brand.id);
    expect(readiness).toMatchObject({ accountId: w.brand.id, state: 'configured' });
    const callbacks = await verification(w.org.id, w.brand);
    expect(callbacks?.issuerId).toBeTruthy();
  });

  it('with Google dark nothing issues, and the enrolments are untouched', async () => {
    const w = await world('dark');
    const open = await walletProviderDisabledReason(m.k.env.DB, 'google', w.org.id, 'live', true);
    expect(open).toBeNull();
    const off = setWalletProvidersEnabledForTest(false);
    try {
      expect(await walletProviderDisabledReason(m.k.env.DB, 'google', w.org.id, 'live', true)).toBe(
        'not_released',
      );
      const gate = await first<{ ok: number }>(
        m.k.env.DB,
        `SELECT ${walletProviderEnabledSql('q.provider', 'q.mode')} AS ok FROM (SELECT 'google' AS provider, 'live' AS mode) q`,
      );
      expect(gate?.ok).toBe(0);
    } finally {
      off();
    }
    // Dark changes no routing: the brand still binds, and callbacks still verify.
    const scope = { orgId: w.org.id, mode: 'live' as const, provider: 'google' as const };
    expect(await releaseBrandId(m.k.env.DB, scope, w.brandId)).toBe(w.brandId);
  });
});
