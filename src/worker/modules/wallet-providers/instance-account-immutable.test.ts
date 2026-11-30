// MI1-8c: an instance's account_id is set once, at activation, and never changes, so a pass stays on its issuer.
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { all, first, run } from '../../platform/db.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { seedInstance } from './wallet-roundtrip-test-fixtures.ts';

beforeAll(() => {
  setWalletProvidersEnabledForTest(true);
});

/** The seed writes around the insert guards; the update triggers under test stay. */
async function dropInsertTriggers() {
  const rows = await all<{ name: string; sql: string }>(
    env.DB,
    `SELECT name, sql FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%BEFORE INSERT%'
     AND tbl_name IN ('wallet_provider_instances', 'wallet_provider_instance_operations',
       'template_candidates', 'template_approvals', 'template_releases')
     AND name NOT LIKE 'wallet_enrolment_gate_%'`,
  );
  for (const { name } of rows) await run(env.DB, `DROP TRIGGER ${name}`);
  return rows;
}

const accountOf = async (orgId: string, provider: string) => {
  const row = await first<{ id: string; revision: number }>(
    env.DB,
    "SELECT id, revision FROM wallet_provider_accounts WHERE org_id = ? AND provider = ? AND mode = 'live'",
    [orgId, provider],
  );
  if (!row) throw new Error(`no ${provider} account`);
  return row;
};

async function active() {
  const f = await setupWalletOfferKit({ google: 'configured', samsung: 'configured' });
  const google = await accountOf(f.pass.orgId, 'google');
  const dropped = await dropInsertTriggers();
  const seeded = await seedInstance(
    f,
    f.pass,
    { accountId: google.id, revision: google.revision },
    null,
  );
  // Only the replace guard comes back: the other insert guards judge issuance, not the account.
  for (const { name, sql } of dropped)
    if (name === 'wallet_provider_instances_account_replace') await run(env.DB, sql);
  // A real second account of the org, so a missing row is not what refuses.
  const other = (await accountOf(f.pass.orgId, 'samsung')).id;
  return { f, google, seeded, other };
}

const accountIdOf = async (instanceId: string) =>
  (
    await first<{ a: string | null }>(
      env.DB,
      'SELECT account_id AS a FROM wallet_provider_instances WHERE id = ?',
      [instanceId],
    )
  )?.a;

describe('instance account_id', () => {
  it('refuses a direct update to another account', async () => {
    const w = await active();
    await expect(
      run(env.DB, 'UPDATE wallet_provider_instances SET account_id = ? WHERE id = ?', [
        w.other,
        w.seeded.instanceId,
      ]),
    ).rejects.toThrow(/immutable/);
    expect(await accountIdOf(w.seeded.instanceId)).toBe(w.google.id);
  });

  it('refuses clearing it', async () => {
    const w = await active();
    await expect(
      run(env.DB, 'UPDATE wallet_provider_instances SET account_id = NULL WHERE id = ?', [
        w.seeded.instanceId,
      ]),
    ).rejects.toThrow();
    expect(await accountIdOf(w.seeded.instanceId)).toBe(w.google.id);
  });

  it('refuses a rebind together with a new release, as activation would write it', async () => {
    const w = await active();
    await expect(
      run(
        env.DB,
        `UPDATE wallet_provider_instances SET lifecycle = 'active', account_id = ?,
          identity_projection_release_id = ?, updated_at = updated_at + 1 WHERE id = ?`,
        [w.other, w.seeded.releaseId, w.seeded.instanceId],
      ),
    ).rejects.toThrow(/immutable/);
    expect(await accountIdOf(w.seeded.instanceId)).toBe(w.google.id);
  });

  it('the activation statement only touches a ready placeholder, so an active instance keeps its account', async () => {
    const w = await active();
    const result = await run(
      env.DB,
      `UPDATE wallet_provider_instances AS target SET lifecycle = 'active', account_id = ?
       WHERE target.id = ? AND target.lifecycle = 'ready'`,
      [w.other, w.seeded.instanceId],
    );
    expect(result.changes).toBe(0);
    expect(await accountIdOf(w.seeded.instanceId)).toBe(w.google.id);
  });

  it('refuses a replace that would put the row on another account', async () => {
    const w = await active();
    await expect(
      run(
        env.DB,
        `INSERT OR REPLACE INTO wallet_provider_instances (id, pass_id, org_id, mode, provider, account_id,
          identity_projection_release_id, credential_generation, lifecycle, desired_version,
          desired_operation_id, created_at, updated_at, credential_keyset_commitment)
         SELECT id, pass_id, org_id, mode, provider, ?, identity_projection_release_id, credential_generation,
          lifecycle, desired_version, desired_operation_id, created_at, updated_at, credential_keyset_commitment
         FROM wallet_provider_instances WHERE id = ?`,
        [w.other, w.seeded.instanceId],
      ),
    ).rejects.toThrow(/immutable/);
    expect(await accountIdOf(w.seeded.instanceId)).toBe(w.google.id);
  });
});
