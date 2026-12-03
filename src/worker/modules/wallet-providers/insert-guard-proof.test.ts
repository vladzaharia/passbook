// M1-01: a revoked or revoking copy inserted directly needs the same release proof as an active one (0486).
import { env } from 'cloudflare:workers';
import { beforeAll, describe, expect, it } from 'vitest';
import { first, run } from '../../platform/db.ts';
import { requireCredentialRefKeyset } from '../passes/credential-keyset.ts';
import { setupWalletOfferKit } from './offers-test-fixtures.ts';
import { setWalletProvidersEnabledForTest } from './provider-policy.ts';
import { releaseRows } from './release-test-fixtures.ts';
import {
  dropInsertGuards,
  enrol,
  platformSource,
  seedInstance,
  verificationOf,
} from './wallet-roundtrip-test-fixtures.ts';

const GUARD = 'wallet_provider_generation_insert_guard';
const REFUSED = 'provider issuance is unavailable';

beforeAll(() => {
  setWalletProvidersEnabledForTest(true);
});

describe('insert guard release proof', () => {
  it('refuses a revoked or revoking insert with no proof and accepts one with it', async () => {
    const f = await setupWalletOfferKit({
      google: 'absent',
      samsung: 'absent',
      holderEmail: 'h@example.test',
    });
    const { kit } = f;
    kit.clock.set(Date.now());
    const db = env.DB;
    const guard = await first<{ sql: string }>(
      db,
      "SELECT sql FROM sqlite_master WHERE type = 'trigger' AND name = ?",
      [GUARD],
    );
    if (!guard) throw new Error('The insert guard is missing.');
    await dropInsertGuards(db);
    await releaseRows(db, 'released');
    const orgId = kit.org.id;
    const source = await platformSource(f, 'test', '33880000000300001');
    const account = await enrol(f, orgId, 'test', source, true);
    const verification = await verificationOf(f, orgId, 'test', account);
    const proofPass = await kit.pass({ mode: 'test', holderEmail: 'h@example.test' });
    const seeded = await seedInstance(f, proofPass, account, verification);
    await run(
      db,
      `UPDATE template_candidates SET provider_account_epoch =
        (SELECT authority_epoch FROM wallet_provider_accounts WHERE id = ?) WHERE provider_account_id = ?`,
      [account.accountId, account.accountId],
    );
    await run(db, guard.sql);

    const keyset = await requireCredentialRefKeyset(db, kit.env);
    const insert = async (lifecycle: 'revoked' | 'revoking', withProof: boolean) => {
      const pass = await kit.pass({ mode: 'test', holderEmail: 'h@example.test' });
      return run(
        db,
        `INSERT INTO wallet_provider_instances (id, pass_id, org_id, mode, provider, account_id,
          identity_projection_release_id, credential_generation, lifecycle, desired_version,
          desired_operation_id, created_at, updated_at, credential_keyset_commitment)
         SELECT ?, ?, org_id, mode, provider, ?, ?, credential_generation, ?, 1, desired_operation_id, created_at, updated_at, ?
         FROM wallet_provider_instances WHERE id = ?`,
        [
          kit.ctx.ids.id(),
          pass.id,
          withProof ? account.accountId : null,
          withProof ? seeded.releaseId : null,
          lifecycle,
          keyset,
          seeded.instanceId,
        ],
      );
    };
    for (const lifecycle of ['revoked', 'revoking'] as const) {
      await expect(insert(lifecycle, false)).rejects.toThrow(REFUSED);
      await expect(insert(lifecycle, true)).resolves.toBeDefined();
    }
  });
});
