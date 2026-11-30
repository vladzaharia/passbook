import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { findAccount, findAccountWithCredentialKeyset } from './repo-accounts.ts';
import { findLegacy } from './repo-credential-migrate.ts';
import { findActiveCredential } from './repo-credentials.ts';
import { findEnrolmentGateRow } from './repo-enrolment-gate.ts';
import { findEnrolment, isNewModelAccount } from './repo-enrolments.ts';
import { activeOrgGoogle } from './repo-google-managed.ts';

beforeAll(() => {
  setWalletProvidersEnabledForTest(true);
});

const HASH = 'a'.repeat(64);

describe('brand-scoped enrolment rows', () => {
  it('every pick-one reader still returns the org row when a brand row exists', async () => {
    const { kit } = await setupWalletOfferKit({
      google: 'configured',
      samsung: 'absent',
      holderEmail: 'h@example.test',
    });
    const db = env.DB;
    const orgId = kit.org.id;
    const org = await first<{ id: string }>(
      db,
      "SELECT id FROM wallet_provider_accounts WHERE org_id = ? AND mode = 'live' AND provider = 'google'",
      [orgId],
    );
    if (!org) throw new Error('no org enrolment');
    await run(
      db,
      `INSERT INTO brands (id, org_id, name, branding, status, revision, created_at, updated_at)
       VALUES ('brand-1', ?, 'B', '{}', 'active', 1, 1, 1)`,
      [orgId],
    );
    await run(
      db,
      `INSERT INTO wallet_provider_accounts (id, org_id, brand_id, mode, provider, created_at, updated_at)
       VALUES ('brand-acct', ?, 'brand-1', 'live', 'google', 1, 1)`,
      [orgId],
    );
    await run(
      db,
      `INSERT INTO wallet_credentials (id, scope, org_id, mode, provider, identity_hash, identity_hint, created_at, updated_at)
       VALUES ('org-cred', 'org', ?, 'live', 'google', ?, 'aaaa', 1, 1)`,
      [orgId, HASH],
    );
    await run(
      db,
      `INSERT INTO wallet_credentials (id, scope, org_id, brand_id, mode, provider, identity_hash, identity_hint, created_at, updated_at)
       VALUES ('brand-cred', 'org', ?, 'brand-1', 'live', 'google', ?, 'bbbb', 1, 1)`,
      [orgId, 'b'.repeat(64)],
    );
    const scope = { orgId, mode: 'live' as const, provider: 'google' as const, brandId: null };

    expect((await findAccount(db, scope))?.id).toBe(org.id);
    expect((await findAccountWithCredentialKeyset(db, scope))?.id).toBe(org.id);
    expect((await findEnrolment(db, orgId, 'live', 'google', null))?.id).toBe(org.id);
    expect((await findEnrolment(db, orgId, 'live', 'google'))?.id).toBe(org.id);
    expect(await findEnrolmentGateRow(db, 'google', orgId, 'live', null)).not.toBeNull();
    // The org row is a legacy account; the brand row has no source: neither is new-model.
    expect(await isNewModelAccount(db, orgId, 'live', 'google', null)).toBe(false);
    expect((await findLegacy(db, orgId, 'live', 'google'))?.id).toBe(org.id);
    expect((await findActiveCredential(db, orgId, 'live', 'google', null))?.id).toBe('org-cred');
    expect((await activeOrgGoogle(db, orgId, 'live', null))?.id).toBe('org-cred');

    // Naming the brand reaches the brand row, never the org's.
    expect((await findAccount(db, { ...scope, brandId: 'brand-1' }))?.id).toBe('brand-acct');
    expect((await findActiveCredential(db, orgId, 'live', 'google', 'brand-1'))?.id).toBe(
      'brand-cred',
    );
    expect((await activeOrgGoogle(db, orgId, 'live', 'brand-1'))?.id).toBe('brand-cred');
  });
});
